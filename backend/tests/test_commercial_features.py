"""
商业化核心改造点单元测试（test_commercial_features.py）

覆盖：
1. Token 估算与多模型价格表计算（OpenAI / Claude / DeepSeek / Gemini / Free 模型）
2. 商品 FAQ CSV 多源解析与行号溯源元数据注入
3. 防幻觉低相似度阈值守门（低分触发短路兜底 + 高分正常放行）
4. SQLite 工单 CRUD、会话日志写入与 AI 自动解决率/成本聚合统计
5. Slack / 飞书 / 企业微信 Webhook 渠道识别与载荷结构构造
"""

from __future__ import annotations

import os
import tempfile
import unittest

from langchain_core.documents import Document

from app.agents.pipeline import (
    build_low_confidence_reply,
    evaluate_retrieval_confidence,
)
from app.services.cost_tracker import (
    build_usage_metrics,
    calculate_cost_usd,
    estimate_tokens,
)
from app.services.pdf_processor import PDFProcessor
from app.services.support_store import SupportStore
from app.services.webhook_notifier import (
    build_webhook_payload,
    detect_webhook_channel,
)


class TestCommercialFeatures(unittest.TestCase):
    def test_cost_tracker_pricing_and_estimation(self) -> None:
        # 免费模型费用必须为 0
        self.assertEqual(calculate_cost_usd("openai/gpt-oss-20b:free", 1000, 500), 0.0)
        # 商用模型应正确计算 USD 费用
        deepseek_cost = calculate_cost_usd("deepseek-chat", 1000, 500)
        claude_cost = calculate_cost_usd("anthropic/claude-3.5-sonnet", 1000, 500)
        self.assertGreater(deepseek_cost, 0.0)
        self.assertGreater(claude_cost, deepseek_cost)

        # 中英文混合文本 Token 估算与 usage 构建
        self.assertGreater(estimate_tokens("你好世界 hello world"), 0)
        metrics = build_usage_metrics(
            model_id="gpt-4o-mini",
            prompt_text="What is your return policy?",
            completion_text="You can return items within 30 days.",
        )
        self.assertGreater(metrics["total_tokens"], 0)
        self.assertGreater(metrics["estimated_cost_usd"], 0.0)
        self.assertTrue(metrics["usage_estimated"])

    def test_csv_faq_processor(self) -> None:
        csv_bytes = (
            "SKU,Question,Answer\n"
            "AURA-PRO-X1,What is the warranty?,24 months hardware warranty.\n"
            "AURA-BUDS-S2,Is it waterproof?,Yes IPX7 sweat resistant.\n"
        ).encode("utf-8")

        processor = PDFProcessor()
        self.assertTrue(PDFProcessor.is_supported_filename("store_faq.csv"))
        result = processor.process_uploaded_file(csv_bytes, "store_faq.csv")
        self.assertEqual(result.file_type, "csv")
        self.assertEqual(result.total_pages, 2)
        self.assertGreaterEqual(result.total_chunks, 2)
        self.assertIn("24 months hardware warranty", result.chunks[0].page_content)
        self.assertEqual(result.chunks[0].metadata.get("page"), "Row 1")

        # 回归验证：OptimizerAgent 处理 CSV 字符串页码（"Row 1"）不应触发 str * float 异常
        from app.agents.optimizer import OptimizerAgent

        optimizer = OptimizerAgent()
        result.chunks[0].metadata["rrf_score"] = 0.015
        result.chunks[1].metadata["rrf_score"] = 0.032
        _, fitted = optimizer.process(("Is it waterproof?", result.chunks), {})
        self.assertEqual(fitted[0].metadata.get("page"), "Row 2")

    def test_anti_hallucination_confidence_guardrail(self) -> None:
        low_doc = Document(
            page_content="Shipping policy",
            metadata={"vector_score": 0.12, "bm25_score": 0.0},
        )
        low_conf, max_sim = evaluate_retrieval_confidence([low_doc], "hybrid", 0.25)
        self.assertTrue(low_conf)
        self.assertAlmostEqual(max_sim or 0.0, 0.12, places=2)

        high_doc = Document(
            page_content="30-day return policy",
            metadata={"vector_score": 0.78, "bm25_score": 2.4},
        )
        low_conf_2, max_sim_2 = evaluate_retrieval_confidence([high_doc], "hybrid", 0.25)
        self.assertFalse(low_conf_2)
        self.assertAlmostEqual(max_sim_2 or 0.0, 0.78, places=2)

        # 中英文兜底文案区分
        self.assertIn("Contact Human", build_low_confidence_reply("Do you accept Dogecoin?"))
        self.assertIn("转人工客服", build_low_confidence_reply("你们支持狗狗币支付吗？"))

    def test_support_store_tickets_and_analytics(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            db_file = os.path.join(tmpdir, "test_support.db")
            store = SupportStore(db_path=db_file)

            # 记录 2 条 AI 解决 + 1 条转人工触发日志
            store.record_chat_log(
                session_id="s-1",
                question="Return policy?",
                answer="30 days free return.",
                model_used="deepseek-chat",
                retrieval_ms=18.5,
                total_ms=420.0,
                prompt_tokens=120,
                completion_tokens=40,
                total_tokens=160,
                estimated_cost_usd=0.0001,
                needs_human_handoff=False,
            )
            store.record_chat_log(
                session_id="s-1",
                question="Pay with Dogecoin?",
                answer="Fallback to human.",
                model_used="guardrail/anti-hallucination",
                retrieval_ms=11.5,
                total_ms=12.0,
                total_tokens=0,
                estimated_cost_usd=0.0,
                needs_human_handoff=True,
                handoff_reason="low_similarity",
            )

            ticket = store.create_ticket(
                session_id="s-1",
                customer_email="buyer@shop.com",
                customer_name="Jane",
                question="Need bulk B2B quote",
                reason="user_requested",
                source_channel="widget",
            )
            self.assertTrue(ticket["ticket_code"].startswith("TK-"))
            self.assertEqual(ticket["status"], "open")

            updated = store.update_ticket_status(ticket["id"], "resolved")
            self.assertIsNotNone(updated)
            self.assertEqual(updated["status"], "resolved")

            summary = store.get_analytics_summary()
            self.assertEqual(summary["total_conversations"], 2)
            self.assertEqual(summary["ai_resolved_count"], 1)
            self.assertEqual(summary["handoff_triggered_count"], 1)
            self.assertEqual(summary["ai_resolution_rate"], 50.0)
            self.assertEqual(summary["total_tickets"], 1)
            self.assertEqual(summary["open_tickets"], 0)
            self.assertEqual(summary["total_tokens"], 160)

            # 验证方案 A：不同 session_id 之间的 Webhook 配置严格隔离且支持清空
            saved_a = store.save_session_webhook_config(
                "session-A",
                {
                    "feishu_webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/userA",
                    "feishu_webhook_secret": "sec-A",
                    "wecom_webhook_url": "",
                    "slack_webhook_url": "",
                },
            )
            self.assertEqual(
                saved_a["feishu_webhook_url"],
                "https://open.feishu.cn/open-apis/bot/v2/hook/userA",
            )
            # 访客 B 读不到访客 A 的任何 Webhook URL 或密钥
            cfg_b = store.get_session_webhook_config("session-B")
            self.assertEqual(cfg_b["feishu_webhook_url"], "")
            self.assertEqual(cfg_b["feishu_webhook_secret"], "")

            # 清空访客 A 后即刻清除
            store.clear_session_webhook_config("session-A")
            self.assertEqual(
                store.get_session_webhook_config("session-A")["feishu_webhook_url"],
                "",
            )

            # 验证防刷每日 IP 配额与全站当日费用统计
            ok1, cnt1 = store.check_and_increment_ip_daily_quota("1.2.3.4", "ask", 2)
            ok2, cnt2 = store.check_and_increment_ip_daily_quota("1.2.3.4", "ask", 2)
            ok3, cnt3 = store.check_and_increment_ip_daily_quota("1.2.3.4", "ask", 2)
            self.assertTrue(ok1 and ok2)
            self.assertEqual((cnt1, cnt2, cnt3), (1, 2, 2))
            self.assertFalse(ok3)

            today = store.get_today_global_usage()
            self.assertEqual(today["ask_count"], 2)
            self.assertAlmostEqual(today["total_cost_usd"], 0.0001, places=5)

    def test_webhook_channel_detection_and_payloads(self) -> None:
        self.assertEqual(
            detect_webhook_channel("https://hooks.slack.com/services/T00/B00/XXX"),
            "slack",
        )
        self.assertEqual(
            detect_webhook_channel("https://discord.com/api/webhooks/123/abc"),
            "discord",
        )
        self.assertEqual(
            detect_webhook_channel("https://acme.webhook.office.com/webhookb2/xyz"),
            "teams",
        )
        self.assertEqual(
            detect_webhook_channel("https://api.telegram.org/bot123:abc/sendMessage"),
            "telegram",
        )
        self.assertEqual(
            detect_webhook_channel("https://graph.facebook.com/v20.0/12345/messages"),
            "whatsapp",
        )
        self.assertEqual(
            detect_webhook_channel("https://hooks.zapier.com/hooks/catch/123/abc"),
            "custom",
        )
        self.assertEqual(
            detect_webhook_channel("https://open.feishu.cn/open-apis/bot/v2/hook/abc"),
            "feishu",
        )
        self.assertEqual(
            detect_webhook_channel("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1"),
            "wecom",
        )

        discord_payload = build_webhook_payload(
            "discord",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertIn("embeds", discord_payload)

        teams_payload = build_webhook_payload(
            "teams",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertEqual(teams_payload["@type"], "MessageCard")

        tg_payload = build_webhook_payload(
            "telegram",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Need <help>",
            reason="low_similarity",
            telegram_chat_id="-100123",
        )
        self.assertEqual(tg_payload["chat_id"], "-100123")
        self.assertEqual(tg_payload["parse_mode"], "HTML")
        self.assertIn("&lt;help&gt;", tg_payload["text"])

        wa_payload = build_webhook_payload(
            "whatsapp",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
            whatsapp_to_number="14155552671",
        )
        self.assertEqual(wa_payload["messaging_product"], "whatsapp")
        self.assertEqual(wa_payload["to"], "14155552671")

        custom_payload = build_webhook_payload(
            "custom",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertEqual(custom_payload["event"], "ticket.created")

        # 验证 SSRF 域名白名单校验与密钥脱敏
        from app.services.webhook_notifier import mask_secret_value, validate_webhook_url

        self.assertTrue(
            validate_webhook_url("feishu", "https://open.feishu.cn/open-apis/bot/v2/hook/abc")[0]
        )
        self.assertFalse(
            validate_webhook_url("feishu", "http://127.0.0.1:8000/internal")[0]
        )
        self.assertFalse(
            validate_webhook_url("slack", "https://evil.example.com/hook")[0]
        )
        masked = mask_secret_value("https://open.feishu.cn/open-apis/bot/v2/hook/secret1234")
        self.assertIn("••••••", masked)
        self.assertNotIn("secret1234", masked)

        feishu_payload = build_webhook_payload(
            "feishu",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertEqual(feishu_payload["msg_type"], "post")

        wecom_payload = build_webhook_payload(
            "wecom",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertEqual(wecom_payload["msgtype"], "markdown")

        slack_payload = build_webhook_payload(
            "slack",
            ticket_code="TK-123456",
            customer_email="a@b.com",
            question="Help",
            reason="low_similarity",
        )
        self.assertIn("blocks", slack_payload)

    def test_assembler_prunes_irrelevant_cross_document_citations(self) -> None:
        from app.agents.assembler import AssemblerAgent

        shipping_doc = Document(
            page_content="美国及欧盟订单满 $75 免标准运费（3-5 个工作日送达），国际物流通常 6-10 个工作日送达。",
            metadata={
                "doc_id": "faq-1",
                "source_file": "aura_audio_ecommerce_faq_v2.csv",
                "page": "Row 1",
                "rrf_score": 0.0323,
                "bm25_score": 91.36,
                "retrieval_source": "hybrid",
            },
        )
        baking_doc = Document(
            page_content="法式乡村酸面包常温纸袋保存 1-2 天，切片密封冷冻可保存 30 天，190°C 复烤 4-5 分钟。",
            metadata={
                "doc_id": "bake-1",
                "source_file": "baking_handbook_test.pdf",
                "page": "5",
                "rrf_score": 0.0313,
                "bm25_score": 4.76,
                "retrieval_source": "hybrid",
            },
        )

        assembler = AssemblerAgent()
        result = assembler.process(
            "美国及欧盟订单满 $75 免标准运费，3-5 个工作日送达；国际物流通常 6-10 个工作日送达。",
            {
                "include_sources": True,
                "optimized_chunks": [shipping_doc, baking_doc],
            },
        )
        details = result["source_details"]
        self.assertEqual(len(details), 1)
        self.assertEqual(details[0]["file_name"], "aura_audio_ecommerce_faq_v2.csv")

    def test_language_detection_for_split_zh_en_csv(self) -> None:
        self.assertEqual(
            PDFProcessor.detect_language("标准回答：支持 30 天退换货", "aura_audio_faq_zh.csv"),
            "zh",
        )
        self.assertEqual(
            PDFProcessor.detect_language("30-day return policy", "aura_audio_faq_en.csv"),
            "en",
        )

    def test_turnstile_and_budget_alert_guardrails(self) -> None:
        from app.services.turnstile import verify_turnstile_token
        from app.services.webhook_notifier import build_budget_alert_payload

        # 未配置密钥时自动关闭校验，不阻塞本地开发
        ok_disabled, reason_disabled = verify_turnstile_token(None, "1.2.3.4", secret_key="")
        self.assertTrue(ok_disabled)
        self.assertEqual(reason_disabled, "disabled")

        # 开启密钥但未携带令牌时拒绝放行
        ok_missing, reason_missing = verify_turnstile_token(
            "", "1.2.3.4", secret_key="0x4AAA_test_secret"
        )
        self.assertFalse(ok_missing)
        self.assertEqual(reason_missing, "missing_token")

        # 每日告警去重：同一 UTC 日内仅首次抢占返回 True
        with tempfile.TemporaryDirectory() as tmp:
            store = SupportStore(db_path=os.path.join(tmp, "alerts.db"))
            self.assertTrue(store.claim_daily_alert("budget_threshold_alert", "80%"))
            self.assertFalse(store.claim_daily_alert("budget_threshold_alert", "85%"))

        # 飞书 / Telegram 80% 预算预警载荷构造验证
        feishu_alert = build_budget_alert_payload(
            "feishu",
            day="2026-12-28",
            total_cost_usd=0.82,
            daily_budget_usd=1.0,
            ask_count=120,
            daily_max_ask_global=500,
            ratio_pct=82.0,
            feishu_secret="sec-123",
        )
        self.assertEqual(feishu_alert["msg_type"], "post")
        self.assertIn("sign", feishu_alert)
        self.assertIn("82.0%", feishu_alert["content"]["post"]["zh_cn"]["title"])

        tg_alert = build_budget_alert_payload(
            "telegram",
            day="2026-12-28",
            total_cost_usd=0.82,
            daily_budget_usd=1.0,
            ask_count=120,
            daily_max_ask_global=500,
            ratio_pct=82.0,
            telegram_chat_id="-100888",
        )
        self.assertEqual(tg_alert["chat_id"], "-100888")
        self.assertIn("82.0%", tg_alert["text"])

    def test_vector_store_embedding_meta_and_self_healing_search(self) -> None:
        """验证磁盘索引持久化 embedding_meta.json，且当旧索引绑定异常 Embedding 时可自动重建自愈。"""
        import json
        from unittest.mock import patch
        from langchain_core.documents import Document
        from app.services.embedding_clients import LocalHashEmbeddings
        from app.services.vector_store import VectorStoreService

        class _BrokenEmbeddings(LocalHashEmbeddings):
            def embed_query(self, text: str) -> list[float]:
                raise RuntimeError("Simulated 402 / dimension mismatch")

        with tempfile.TemporaryDirectory() as tmpdir:
            session_id = "22222222-2222-4222-8222-222222222222"
            with patch.object(
                VectorStoreService,
                "sessions_directory",
                staticmethod(lambda: tmpdir),
            ):
                svc = VectorStoreService(session_id)
                docs = [
                    Document(
                        page_content="支持签收后 30 天无理由退换货，3-5 个工作日退款。",
                        metadata={"doc_id": "d1", "source": "faq_zh.csv", "page": "Row 1", "lang": "zh"},
                    )
                ]
                # 强制使用 LocalHashEmbeddings 离线构建（不触发联网）
                with patch.object(svc, "_embedding_candidates", return_value=[]), patch.object(
                    svc, "_make_local_cpu_embeddings", side_effect=RuntimeError("skip local cpu")
                ):
                    svc.create_from_documents(docs)

                meta_file = os.path.join(tmpdir, session_id, "embedding_meta.json")
                self.assertTrue(os.path.exists(meta_file))
                with open(meta_file, "r", encoding="utf-8") as f:
                    saved = json.load(f)
                self.assertEqual(saved["provider"], "local_hash")

                # 模拟旧索引绑了坏掉的 Embedding（例如 0 余额 OpenRouter 或维度不匹配）
                assert svc.vectorstore is not None
                svc.vectorstore.embedding_function = _BrokenEmbeddings()
                with patch.object(svc, "_embedding_candidates", return_value=[]), patch.object(
                    svc, "_make_local_cpu_embeddings", side_effect=RuntimeError("skip local cpu")
                ):
                    hits = svc.hybrid_search("30 天退换货政策", k=2)
                self.assertGreaterEqual(len(hits), 1)
                self.assertIn("30 天无理由退换货", hits[0].page_content)


if __name__ == "__main__":
    unittest.main()
