"""
多文档知识库上传与管理路由（Upload & Documents Routes）

提供接口：
- `POST /upload`：增量上传并解析 PDF / DOCX / MD / TXT 文档，构建向量 + BM25 索引
- `GET /documents`：获取当前匿名会话（X-Chat-Session-Id）下的文档清单
- `DELETE /documents/{doc_id}`：从知识库删除指定文档并重建剩余索引
- `DELETE /documents`：清空当前会话全部文档与索引
- `GET /status`：查询当前会话知识库就绪状态（向后兼容）
"""

from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile

from ..config import get_settings
from ..models import (
    DocumentItem,
    DocumentsListResponse,
    StatusResponse,
    UploadResponse,
)
from ..services.ip_rate_limit import check_reindex_rate_limit, check_upload_rate_limit
from ..services.pdf_processor import PDFProcessor
from ..services.session_vector_registry import SessionVectorRegistry, is_valid_session_id
from ..services.turnstile import require_turnstile
from ..services.usage_counters import increment_pdf_uploads
from ..services.vector_store import VectorStoreService

router = APIRouter(tags=["Documents & Upload"])

# 全局单例服务（由 main.py lifespan 注入）
_pdf_processor: PDFProcessor | None = None
_vector_registry: SessionVectorRegistry | None = None


def get_pdf_processor() -> PDFProcessor:
    """获取文档处理器实例。"""
    global _pdf_processor
    if _pdf_processor is None:
        _pdf_processor = PDFProcessor()
    return _pdf_processor


def get_vector_registry() -> SessionVectorRegistry:
    """获取会话级向量注册表。"""
    global _vector_registry
    if _vector_registry is None:
        raise RuntimeError("SessionVectorRegistry not initialized")
    return _vector_registry


def require_session_id(
    x_chat_session_id: Annotated[str | None, Header()] = None,
) -> str:
    """校验匿名浏览器会话 ID（UUID v4），实现无登录多用户知识库隔离。"""
    sid = (x_chat_session_id or "").strip()
    if not sid or not is_valid_session_id(sid):
        raise HTTPException(
            status_code=400,
            detail="Missing or invalid X-Chat-Session-Id header (send a UUID v4).",
        )
    return sid


def get_vector_service(
    session_id: Annotated[str, Depends(require_session_id)],
) -> VectorStoreService:
    """按会话 UUID 获取或初始化对应的多文档向量/混合检索服务。"""
    return get_vector_registry().get_or_create(session_id)


def set_services(pdf_processor: PDFProcessor, vector_registry: SessionVectorRegistry):
    """在应用启动生命周期中注入全局服务。"""
    global _pdf_processor, _vector_registry
    _pdf_processor = pdf_processor
    _vector_registry = vector_registry


@router.post("/upload", response_model=UploadResponse)
async def upload_document(
    file: UploadFile = File(...),
    _: None = Depends(check_upload_rate_limit),
    __: None = Depends(require_turnstile),
    pdf_processor: PDFProcessor = Depends(get_pdf_processor),
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    增量上传并处理一份文档（支持 PDF / DOCX / Markdown / TXT）。
    """
    fname = file.filename or ""
    if not PDFProcessor.is_supported_filename(fname):
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Allowed formats: PDF, DOCX, MD, TXT, CSV.",
        )

    settings = get_settings()
    if len(vector_service.list_documents()) >= settings.max_documents_per_session:
        raise HTTPException(
            status_code=400,
            detail=f"单会话最多支持上传 {settings.max_documents_per_session} 份文档，请先清理旧文档后再上传。",
        )

    contents = await file.read()

    if len(contents) > settings.max_file_size:
        raise HTTPException(
            status_code=400,
            detail=f"File size exceeds {settings.max_file_size // (1024 * 1024)}MB limit",
        )

    try:
        # 解析并语义切分文档
        result = pdf_processor.process_uploaded_file(contents, fname)

        # 增量写入当前会话的 FAISS + BM25 知识库
        vector_service.add_documents(
            doc_id=result.doc_id,
            file_name=result.file_name,
            file_type=result.file_type,
            file_size=len(contents),
            total_pages=result.total_pages,
            chunks=result.chunks,
        )

        increment_pdf_uploads()
        total_docs = len(vector_service.list_documents())

        return UploadResponse(
            message=f"Successfully processed '{fname}'",
            chunks_created=result.total_chunks,
            file_name=fname or None,
            doc_id=result.doc_id,
            file_type=result.file_type,
            total_pages=result.total_pages,
            total_documents=total_docs,
        )

    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Error processing document: {str(e)}",
        ) from e


@router.get("/documents", response_model=DocumentsListResponse)
async def list_documents(
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    获取当前会话知识库中已上传的所有文档列表。
    """
    docs = vector_service.list_documents()
    items = [DocumentItem(**d) for d in docs]
    total_chunks = sum(item.chunks_count for item in items)
    return DocumentsListResponse(
        documents=items,
        total_documents=len(items),
        total_chunks=total_chunks,
    )


@router.delete("/documents/{doc_id}")
async def delete_document(
    doc_id: str,
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    删除知识库中的单份文档，并自动重建剩余文档的 FAISS 与 BM25 索引。
    """
    removed = vector_service.delete_document(doc_id)
    if not removed:
        raise HTTPException(status_code=404, detail="Document not found in current session.")
    remaining = vector_service.list_documents()
    return {
        "message": "Document deleted successfully",
        "doc_id": doc_id,
        "remaining_documents": len(remaining),
    }


@router.delete("/documents")
async def clear_documents(
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    清空当前会话的全部文档与检索索引。
    """
    vector_service.clear_all_documents()
    return {"message": "All documents cleared", "remaining_documents": 0}


@router.post("/documents/reindex")
async def reindex_documents(
    _: None = Depends(check_reindex_rate_limit),
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    一键重建当前会话所有已上传文档的 FAISS 向量索引与 BM25 关键词索引。
    """
    try:
        result = vector_service.reindex_all()
        return {
            "message": "Knowledge base reindexed successfully",
            **result,
        }
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to reindex knowledge base: {str(e)}",
        ) from e


# 方案 2：按语言拆分为独立实体 CSV（uploads/aura_audio_faq_zh.csv 与 uploads/aura_audio_faq_en.csv）
# 以下为容器未挂载 uploads/ 目录时的内置回退文本
_DEMO_FAQ_ZH_FALLBACK = """SKU,分类,问题,标准回答,政策出处
AURA-PRO-X1,物流配送,国内和国际物流大概几天送达？满多少免运费？,"美国及欧盟订单满 $75 免标准运费（3-5 个工作日送达），加急 2 日达空运运费 $14.99；国际及跨境物流通常 6-10 个工作日送达并提供全程物流追踪。",物流政策 v3.2
AURA-PRO-X1,退换货退款,你们的 30 天退换货和退款政策是什么？,"支持签收后 30 个自然日内无理由全额退款或免费换货（需保持商品完好及配件齐全）。美/英/欧客户免费提供退货面单，仓库验收后 3-5 个工作日内原路退款。",退换货政策 2.1
AURA-PRO-X1,质保售后,AURA Studio Pro X1 降噪耳机质保多久？,"AURA Studio Pro X1 享有 24 个月官方硬件质保，涵盖电池健康度低于 80%、ANC 降噪单元故障及头梁铰链损坏；人为进水或意外跌落损坏不在标准质保范围内。",质保条款 2026
AURA-PRO-X1,产品参数,AURA Studio Pro X1 续航和降噪参数是多少？,"AURA Studio Pro X1 售价 $299，开启自适应混合主动降噪（-46dB）续航达 48 小时（关闭降噪达 65 小时），支持蓝牙 5.4 双设备连接与 USB-C 快充（充电 10 分钟可播放 6 小时）。",产品规格书 AURA-PRO-X1
AURA-BUDS-S2,运动防水,AURA Pulse Buds S2 适合运动佩戴吗？防水等级是多少？,"支持！AURA Pulse Buds S2 售价 $149，具备 IPX7 级防水防汗性能，适合跑步和健身佩戴；搭配无线充电盒总续航 36 小时，并支持头部追踪空间音频。",产品规格书 AURA-BUDS-S2
AURA-DOCK-M1,充电兼容,AURA MagCharge 三合一充电座支持哪些设备同时充电？,"AURA MagCharge 三合一磁吸充电座售价 $89，通过 Qi2 认证支持 15W 磁吸快充，可同时为 iPhone 12-17 系列手机、AURA Pulse Buds S2 耳机和 Apple Watch 手表充电。",产品规格书 AURA-DOCK-M1
GENERAL,订单修改,下单后可以修改地址或取消订单吗？,"下单后 2 小时内且仓库尚未发货前可随时修改或取消订单；一旦生成物流单号，请在签收后发起免费的 30 天退换货。",订单说明 第 4 节
GENERAL,企业批量采购,企业批量采购 50 件以上有什么折扣？,"支持企业 B2B 团购！单笔满 10 件享 85 折（15% 折扣），满 50 件可享 75 折（25% 折扣）批发价并支持定制激光刻字 Logo，点击转人工客服即可获取正式报价单。",企业采购政策
GENERAL,人工客服时间,人工客服在线时间是什么时候？,"人工客服专员服务时间为周一至周五 9:00 - 18:00（EST），紧急质保工单承诺 4 个工作小时内回复。",服务时效 SLA
"""

_DEMO_FAQ_EN_FALLBACK = """SKU,Category,Question,Answer,Policy_Reference
AURA-PRO-X1,Shipping,How fast is shipping and do you offer free delivery?,"We offer free standard shipping on all US and EU orders over $75 (3-5 business days). Express 2-day air shipping is available at checkout for $14.99. International orders typically arrive within 6-10 business days with full tracking.",Shipping Policy v3.2
AURA-PRO-X1,Returns,What is your return and refund policy?,"You can return any AURA product within 30 calendar days of delivery for a full refund or free exchange, provided it is in original condition with accessories. Return shipping labels are free for US/UK/EU customers. Refunds are processed within 3-5 business days after inspection.",Return Policy Section 2.1
AURA-PRO-X1,Warranty,How long is the warranty on AURA Studio Pro X1 headphones?,"Every AURA Studio Pro X1 comes with a 24-month limited hardware warranty covering battery degradation below 80%, ANC driver defects, and headband hinge issues. Accidental liquid damage is not covered under standard warranty.",Warranty Terms 2026
AURA-PRO-X1,Product Specs,What is the battery life and ANC performance of AURA Studio Pro X1?,"AURA Studio Pro X1 ($299) delivers up to 48 hours of playback with Adaptive Hybrid ANC enabled (up to 65 hours with ANC off), Bluetooth 5.4 multipoint pairing, USB-C fast charging (10 minutes = 6 hours playback), and -46dB active noise cancellation.",Spec Sheet AURA-PRO-X1
AURA-BUDS-S2,Product Specs,Are AURA Pulse Buds S2 waterproof for workouts?,"Yes, AURA Pulse Buds S2 ($149) are IPX7 sweat and water resistant, feature 36 hours total battery life with the wireless charging case, and include spatial audio head tracking.",Spec Sheet AURA-BUDS-S2
AURA-DOCK-M1,Product Specs,What devices work with the AURA MagCharge Studio Dock?,"AURA MagCharge Studio Dock ($89) supports Qi2 15W fast wireless charging for iPhone 12-17 series, AURA Pulse Buds S2, and Apple Watch simultaneously.",Spec Sheet AURA-DOCK-M1
GENERAL,Orders,Can I modify or cancel my order after placing it?,"Orders can be modified or canceled within 2 hours of purchase before warehouse dispatch. Once a tracking number is generated, please wait for delivery and initiate a free 30-day return.",Order FAQ Section 4
GENERAL,Discounts,Do you offer bulk or corporate B2B pricing?,"Yes! Orders of 10+ units qualify for 15% corporate discount, and 50+ units qualify for custom laser engraving and 25% wholesale pricing. Contact our B2B team via human handoff for a formal quote.",B2B Sales Guide
GENERAL,Support,What are your human support hours?,"Our human customer specialists are available Monday to Friday, 9:00 AM - 6:00 PM EST via email and live handoff tickets. Urgent warranty tickets receive a reply within 4 business hours.",Support SLA
"""


@router.post("/documents/load-demo", response_model=UploadResponse)
async def load_demo_ecommerce_kb(
    lang: str = "all",
    pdf_processor: PDFProcessor = Depends(get_pdf_processor),
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    一键加载预置多格式演示知识库：
    - `lang=en`：加载 3 份英文虚拟品牌文档（PDF 退换货质保政策 + Markdown 国际物流 FAQ + CSV 商品规格尺码表）
    - `lang=zh`：加载纯中文版 `aura_audio_faq_zh.csv`
    - `lang=all`（默认）：加载中英文全部演示文档，由混合检索引擎按提问语种自动隔离溯源
    """
    try:
        # 自动清理旧版混合/单文件英文 demo，避免重复
        legacy_names = {
            "aura_audio_ecommerce_faq.csv",
            "aura_audio_ecommerce_faq_v2.csv",
            "aura_audio_faq_en.csv",
        }
        for existing in list(vector_service.list_documents()):
            if existing.get("file_name") in legacy_names:
                vector_service.delete_document(str(existing.get("doc_id", "")))

        normalized_lang = (lang or "all").lower().strip()
        project_root = Path(__file__).resolve().parents[3]

        # 构造待加载的 (file_name, disk_path, fallback_text) 清单
        targets: list[tuple[str, Path, str | None]] = []
        if normalized_lang in ("zh", "all"):
            targets.append(
                (
                    "aura_audio_faq_zh.csv",
                    project_root / "uploads" / "aura_audio_faq_zh.csv",
                    _DEMO_FAQ_ZH_FALLBACK,
                )
            )
        if normalized_lang in ("en", "all"):
            demo_en_dir = project_root / "uploads" / "demo_en"
            en_files = [
                (
                    "30_Day_Return_and_Warranty_Policy.pdf",
                    demo_en_dir / "30_Day_Return_and_Warranty_Policy.pdf",
                    None,
                ),
                (
                    "International_Shipping_and_Customs_FAQ.md",
                    demo_en_dir / "International_Shipping_and_Customs_FAQ.md",
                    _DEMO_FAQ_EN_FALLBACK,
                ),
                (
                    "Product_Specs_and_Sizing_Table.csv",
                    demo_en_dir / "Product_Specs_and_Sizing_Table.csv",
                    _DEMO_FAQ_EN_FALLBACK,
                ),
            ]
            for fname, fpath, fb in en_files:
                if fpath.is_file() or fb is not None:
                    targets.append((fname, fpath, fb))

        total_chunks_loaded = 0
        loaded_doc_ids: list[str] = []
        last_name = ""
        last_pages = 0

        for file_name, disk_path, fallback_text in targets:
            existing_match = next(
                (d for d in vector_service.list_documents() if d.get("file_name") == file_name),
                None,
            )
            if existing_match:
                total_chunks_loaded += int(existing_match.get("chunks_count", 0))
                loaded_doc_ids.append(str(existing_match.get("doc_id", "")))
                last_name = file_name
                last_pages = int(existing_match.get("total_pages", 1))
                continue

            if disk_path.is_file():
                raw_bytes = disk_path.read_bytes()
            elif fallback_text is not None:
                raw_bytes = fallback_text.encode("utf-8")
            else:
                continue

            result = pdf_processor.process_uploaded_file(raw_bytes, file_name)
            vector_service.add_documents(
                doc_id=result.doc_id,
                file_name=result.file_name,
                file_type=result.file_type,
                file_size=len(raw_bytes),
                total_pages=result.total_pages,
                chunks=result.chunks,
            )
            total_chunks_loaded += result.total_chunks
            loaded_doc_ids.append(result.doc_id)
            last_name = file_name
            last_pages = result.total_pages

        return UploadResponse(
            message=f"Loaded AURA Audio demo knowledge base ({normalized_lang}).",
            chunks_created=total_chunks_loaded,
            file_name=last_name,
            doc_id=loaded_doc_ids[-1] if loaded_doc_ids else None,
            doc_ids=loaded_doc_ids,
            file_type=Path(last_name).suffix.lstrip(".") if last_name else "csv",
            total_pages=last_pages,
            total_documents=len(vector_service.list_documents()),
        )
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load demo knowledge base: {str(e)}",
        ) from e


@router.get("/status", response_model=StatusResponse)
async def get_status(
    vector_service: VectorStoreService = Depends(get_vector_service),
):
    """
    获取当前会话知识库就绪状态与已加载文档数。
    """
    settings = get_settings()
    is_ready = vector_service.is_ready
    docs_count = len(vector_service.list_documents())

    return StatusResponse(
        status="ready" if is_ready else "waiting",
        message="Knowledge base loaded and ready for questions"
        if is_ready
        else "No documents loaded. Please upload a document first.",
        pdf_loaded=is_ready,
        documents_count=docs_count,
        model=settings.default_model,
    )
