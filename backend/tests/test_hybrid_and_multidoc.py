"""
多格式文档解析、中英文混合检索（BM25 + RRF）与结构化溯源单元测试
"""

import io
import unittest

from docx import Document as DocxDocument
from langchain_core.documents import Document

from app.agents.assembler import AssemblerAgent
from app.services.hybrid_retriever import (
    HybridBM25Index,
    fuse_rrf,
    tokenize_multilingual,
)
from app.services.pdf_processor import PDFProcessor


class TestHybridRetrieverAndMultidoc(unittest.TestCase):
    """验证中文分词、BM25、RRF 融合、DOCX/MD 解析与中文溯源准确性。"""

    def test_multilingual_tokenizer_handles_chinese_and_english(self):
        tokens = tokenize_multilingual("6寸戚风蛋糕上下火150°C烘烤55分钟 Chiffon")
        self.assertIn("戚风", tokens)
        self.assertIn("150", tokens)
        self.assertIn("chiffon", tokens)

    def test_bm25_and_doc_id_filter(self):
        docs = [
            Document(
                page_content="6寸戚风蛋糕需要低筋面粉55g，上下火150度烤50分钟。",
                metadata={"doc_id": "doc-1", "source_file": "baking.pdf", "page": 2, "chunk_index": 0},
            ),
            Document(
                page_content="法式可颂最终发酵温度不可超过27度，否则黄油漏油。",
                metadata={"doc_id": "doc-2", "source_file": "croissant.md", "page": 1, "chunk_index": 0},
            ),
        ]
        index = HybridBM25Index(docs)

        # 全库检索应命中戚风文档
        hits = index.search("戚风蛋糕低筋面粉", k=2)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0][0].metadata["doc_id"], "doc-1")

        # 过滤 doc_ids={"doc-2"} 时不应返回 doc-1
        filtered = index.search("戚风蛋糕低筋面粉", k=2, doc_ids={"doc-2"})
        self.assertEqual(len(filtered), 0)

    def test_rrf_fusion_marks_hybrid_channel(self):
        doc_a = Document(
            page_content="巴斯克芝士蛋糕220度烤25分钟。",
            metadata={"doc_id": "d1", "source_file": "cake.pdf", "page": 4, "chunk_index": 0},
        )
        doc_b = Document(
            page_content="酸面包铸铁锅230度加盖烤20分钟。",
            metadata={"doc_id": "d2", "source_file": "bread.pdf", "page": 3, "chunk_index": 0},
        )
        fused = fuse_rrf(
            vector_hits=[(doc_a, 0.88), (doc_b, 0.72)],
            bm25_hits=[(doc_a, 6.5)],
            k=2,
        )
        self.assertEqual(len(fused), 2)
        self.assertEqual(fused[0].metadata["doc_id"], "d1")
        self.assertEqual(fused[0].metadata["retrieval_source"], "hybrid")
        self.assertIsNotNone(fused[0].metadata["rrf_score"])
        self.assertEqual(fused[1].metadata["retrieval_source"], "vector")

    def test_processor_parses_markdown_and_docx(self):
        processor = PDFProcessor(chunk_size=500, chunk_overlap=50)

        # 测试 Markdown 解析
        md_res = processor.process_uploaded_file(
            "# 烘焙测试\n\n高筋面粉蛋白质含量为12%-14.5%。".encode("utf-8"),
            "guide.md",
        )
        self.assertEqual(md_res.file_type, "md")
        self.assertGreaterEqual(md_res.total_chunks, 1)
        self.assertEqual(md_res.chunks[0].metadata["source_file"], "guide.md")

        # 测试 Word (.docx) 解析
        docx_doc = DocxDocument()
        docx_doc.add_paragraph("法式乡村酸面包水合率为75%。")
        buf = io.BytesIO()
        docx_doc.save(buf)
        docx_res = processor.process_uploaded_file(buf.getvalue(), "sourdough.docx")
        self.assertEqual(docx_res.file_type, "docx")
        self.assertIn("75%", docx_res.chunks[0].page_content)

    def test_assembler_chinese_source_details(self):
        assembler = AssemblerAgent()
        chunk = Document(
            page_content="法式可颂最终发酵温度红线为25-27°C，绝对不可超过28°C。",
            metadata={
                "doc_id": "d-croissant",
                "source_file": "baking_handbook.pdf",
                "page": 4,
                "rrf_score": 0.032,
                "vector_score": 0.85,
                "bm25_score": 5.2,
                "retrieval_source": "hybrid",
            },
        )
        context = {
            "include_sources": True,
            "optimized_chunks": [chunk],
            "retrieval_mode": "hybrid",
            "model_used": "openai/gpt-oss-20b:free",
        }
        out = assembler.process("可颂最终发酵温度不可超过28°C，建议控制在25-27°C。", context)
        self.assertEqual(len(out["source_details"]), 1)
        detail = out["source_details"][0]
        self.assertEqual(detail["file_name"], "baking_handbook.pdf")
        self.assertEqual(detail["page"], "4")
        self.assertEqual(detail["retrieval_source"], "hybrid")


if __name__ == "__main__":
    unittest.main()
