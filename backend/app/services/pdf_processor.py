"""
多格式文档处理服务（PDF / DOCX / Markdown / TXT）

职责：
1. 统一解析多种企业常见文档格式（.pdf, .docx, .md, .txt）。
2. 使用中英文友好的语义分隔符进行分块（RecursiveCharacterTextSplitter）。
3. 为每个分块注入统一的文档元数据（doc_id、source_file、file_type、page、chunk_index），
   支撑多文档知识库管理、按文档过滤检索与可视化原文溯源。
"""

from __future__ import annotations

import csv
import io
import os
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

from docx import Document as DocxDocument
from langchain_community.document_loaders import PyPDFLoader
from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter

from ..config import get_settings

# 支持上传的文档扩展名白名单（含电商商品 FAQ CSV）
SUPPORTED_EXTENSIONS: frozenset[str] = frozenset({".pdf", ".docx", ".md", ".txt", ".csv"})


@dataclass
class ProcessedPDF:
    """
    文档解析与分块结果数据结构（保留原类名以向后兼容）。

    Attributes:
        doc_id: 本次上传生成的唯一文档 ID（UUID）
        chunks: 切分后的 LangChain Document 列表
        file_name: 原始文件名
        file_type: 文件类型（pdf / docx / md / txt）
        total_pages: 总页数或逻辑分段数
        total_chunks: 生成的文本分块总数
    """

    chunks: list[Document]
    file_name: str
    total_pages: int
    total_chunks: int
    doc_id: str = ""
    file_type: str = "pdf"


class PDFProcessor:
    """
    通用多格式文档处理器（兼容原 PDFProcessor 命名）。

    支持格式：
    - PDF (.pdf)：基于 pypdf 按页解析并保留页码
    - Word (.docx)：提取段落与表格文本，按逻辑页分节
    - Markdown (.md) / 纯文本 (.txt)：自动兼容 UTF-8 / GBK 编码并按段落切分
    """

    def __init__(
        self,
        chunk_size: int | None = None,
        chunk_overlap: int | None = None,
    ) -> None:
        settings = get_settings()
        self.chunk_size = chunk_size or settings.chunk_size
        self.chunk_overlap = chunk_overlap or settings.chunk_overlap

        # 优先在段落、换行及中英文句末标点处断开，避免生硬截断语义
        self.text_splitter = RecursiveCharacterTextSplitter(
            chunk_size=self.chunk_size,
            chunk_overlap=self.chunk_overlap,
            length_function=len,
            separators=["\n\n", "\n", "。", "！", "？", "；", ". ", "! ", "? ", " ", ""],
        )

    @staticmethod
    def is_supported_filename(file_name: str) -> bool:
        """检查文件名扩展名是否在支持的文档类型白名单中。"""
        ext = Path(file_name or "").suffix.lower()
        return ext in SUPPORTED_EXTENSIONS

    @staticmethod
    def _decode_text_bytes(raw: bytes) -> str:
        """按 UTF-8 / UTF-8-SIG / GB18030 顺序安全解码文本字节，兼容中文文档。"""
        for encoding in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
            try:
                return raw.decode(encoding)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="ignore")

    def _load_pdf(self, file_path: str) -> list[Document]:
        """加载 PDF 文件，每页转为一条 Document（page 字段统一为 1-based 页码）。"""
        loader = PyPDFLoader(file_path)
        documents = loader.load()
        for idx, doc in enumerate(documents):
            # PyPDFLoader 默认 page 为 0-based，这里统一转为 1-based 方便前端直接展示
            raw_page = doc.metadata.get("page")
            doc.metadata["page"] = (int(raw_page) + 1) if isinstance(raw_page, int) else (idx + 1)
        return documents

    def _load_docx(self, file_path: str) -> list[Document]:
        """加载 Word (.docx) 文件，提取正文段落与表格内容并按约 2500 字分组为逻辑页。"""
        docx_file = DocxDocument(file_path)
        blocks: list[str] = []

        # 提取正文段落
        for para in docx_file.paragraphs:
            text = para.text.strip()
            if text:
                blocks.append(text)

        # 提取表格中的每一行（以 " | " 拼接单元格，便于检索表格数据）
        for table in docx_file.tables:
            for row in table.rows:
                cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                if cells:
                    blocks.append(" | ".join(cells))

        if not blocks:
            return []

        # 将段落合并为多个逻辑页，便于前端溯源定位
        pages: list[Document] = []
        current_buf: list[str] = []
        current_len = 0
        page_num = 1
        for block in blocks:
            current_buf.append(block)
            current_len += len(block)
            if current_len >= 2500:
                pages.append(
                    Document(
                        page_content="\n\n".join(current_buf),
                        metadata={"page": page_num},
                    )
                )
                current_buf = []
                current_len = 0
                page_num += 1

        if current_buf:
            pages.append(
                Document(
                    page_content="\n\n".join(current_buf),
                    metadata={"page": page_num},
                )
            )
        return pages

    def _load_plain_text(self, file_path: str) -> list[Document]:
        """加载 Markdown (.md) 或纯文本 (.txt) 文件，按逻辑长度分页。"""
        with open(file_path, "rb") as f:
            text = self._decode_text_bytes(f.read()).strip()

        if not text:
            return []

        # 按双换行切分段落并聚合为逻辑页
        paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
        pages: list[Document] = []
        current_buf: list[str] = []
        current_len = 0
        page_num = 1

        for para in paragraphs:
            current_buf.append(para)
            current_len += len(para)
            if current_len >= 2500:
                pages.append(
                    Document(
                        page_content="\n\n".join(current_buf),
                        metadata={"page": page_num},
                    )
                )
                current_buf = []
                current_len = 0
                page_num += 1

        if current_buf:
            pages.append(
                Document(
                    page_content="\n\n".join(current_buf),
                    metadata={"page": page_num},
                )
            )
        return pages

    def _load_csv(self, file_path: str) -> list[Document]:
        """
        加载商品 FAQ / 产品目录 CSV 文件（支持 UTF-8 / GBK 编码）。

        自动适配常见电商 FAQ 表头（如 question/answer、问题/回答、sku/product/price/policy 等），
        每行转为一条语义完整的检索文本，并保留 `Row N` 作为溯源页码标识。
        """
        with open(file_path, "rb") as f:
            decoded = self._decode_text_bytes(f.read()).strip()

        if not decoded:
            return []

        reader = csv.DictReader(io.StringIO(decoded))
        if not reader.fieldnames:
            return self._load_plain_text(file_path)

        pages: list[Document] = []
        for row_idx, row in enumerate(reader, start=1):
            parts: list[str] = []
            for raw_key, raw_val in row.items():
                key = (raw_key or "").strip()
                val = (raw_val or "").strip()
                if key and val:
                    parts.append(f"{key}: {val}")
            if not parts:
                continue
            pages.append(
                Document(
                    page_content="\n".join(parts),
                    metadata={"page": f"Row {row_idx}"},
                )
            )
        return pages

    @staticmethod
    def detect_language(text: str, file_name: str = "") -> str:
        """
        根据文件名后缀或正文汉字占比识别文档主语言（返回 'zh' 或 'en'）。
        """
        lower_name = (file_name or "").lower()
        if "_zh." in lower_name or "-zh." in lower_name:
            return "zh"
        if "_en." in lower_name or "-en." in lower_name:
            return "en"
        sample = (text or "")[:2000]
        if not sample:
            return "en"
        cjk = sum(1 for ch in sample if "\u4e00" <= ch <= "\u9fff")
        return "zh" if (cjk / max(1, len(sample))) >= 0.08 or cjk >= 12 else "en"

    def process_file(
        self,
        file_path: str,
        file_name: str = "document.pdf",
        doc_id: str | None = None,
    ) -> ProcessedPDF:
        """
        根据扩展名解析本地文件并切分为文本分块。

        Args:
            file_path: 磁盘文件路径
            file_name: 原始文件名（用于扩展名识别与溯源展示）
            doc_id: 可选指定文档 ID，默认自动生成 UUID

        Returns:
            ProcessedPDF 对象
        """
        ext = Path(file_name).suffix.lower() or Path(file_path).suffix.lower() or ".pdf"
        if ext not in SUPPORTED_EXTENSIONS:
            raise ValueError(
                f"Unsupported file format '{ext}'. Supported formats: PDF, DOCX, MD, TXT, CSV."
            )

        if ext == ".pdf":
            documents = self._load_pdf(file_path)
        elif ext == ".docx":
            documents = self._load_docx(file_path)
        elif ext == ".csv":
            documents = self._load_csv(file_path)
        else:
            documents = self._load_plain_text(file_path)

        if not documents:
            raise ValueError(f"Document '{file_name}' appears to be empty or could not be parsed.")

        resolved_doc_id = doc_id or str(uuid.uuid4())
        file_type = ext.lstrip(".")
        combined_sample = "\n".join(d.page_content[:400] for d in documents[:5])
        doc_lang = self.detect_language(combined_sample, file_name=file_name)

        # 为原始页注入统一文档标识与语言标签（支撑方案 2 中英独立文档隔离检索）
        for doc in documents:
            doc.metadata["doc_id"] = resolved_doc_id
            doc.metadata["source_file"] = file_name
            doc.metadata["file_type"] = file_type
            doc.metadata["lang"] = doc_lang

        # 语义切分
        chunks = self.text_splitter.split_documents(documents)
        if not chunks:
            raise ValueError(f"Document '{file_name}' contains no extractable text.")

        for i, chunk in enumerate(chunks):
            chunk.metadata["doc_id"] = resolved_doc_id
            chunk.metadata["source_file"] = file_name
            chunk.metadata["file_type"] = file_type
            chunk.metadata["lang"] = doc_lang
            chunk.metadata["chunk_index"] = i
            chunk.metadata["total_chunks"] = len(chunks)

        return ProcessedPDF(
            doc_id=resolved_doc_id,
            chunks=chunks,
            file_name=file_name,
            file_type=file_type,
            total_pages=len(documents),
            total_chunks=len(chunks),
        )

    def process_uploaded_file(
        self,
        file_content: bytes,
        file_name: str,
        doc_id: str | None = None,
    ) -> ProcessedPDF:
        """
        处理内存中的上传文件字节：写入临时文件 → 解析分块 → 自动清理临时文件。
        """
        ext = Path(file_name or "document.pdf").suffix.lower() or ".pdf"
        if ext not in SUPPORTED_EXTENSIONS:
            raise ValueError(
                f"Unsupported file format '{ext}'. Supported formats: PDF, DOCX, MD, TXT, CSV."
            )

        with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp_file:
            tmp_file.write(file_content)
            tmp_path = tmp_file.name

        try:
            return self.process_file(tmp_path, file_name=file_name, doc_id=doc_id)
        finally:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
