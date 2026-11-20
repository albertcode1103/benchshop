"""Unified, cross-platform PDF generation for BOTEN business documents."""

import hashlib
from .pdf_identity import pdf_identity
from .catalog_order import catalog_code_key
from .quote_lines import line_price, positive_integer, visible_quote_lines
from .account_errors import AccountError
import logging
import os
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from io import BytesIO
from pathlib import Path
import re
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape
from urllib.parse import unquote, urlsplit
try:
    from zoneinfo import ZoneInfo
except ImportError:  # Python 3.8 compatibility on the local/NAS runtime.
    from pytz import timezone as ZoneInfo

from reportlab.lib import colors
from reportlab.lib import utils as reportlab_utils
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfdoc, pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdf_canvas
from reportlab.platypus import BaseDocTemplate, Frame, Image as PdfImage, PageTemplate, Paragraph, Spacer, Table, TableStyle
from PIL import Image as PillowImage, UnidentifiedImageError

from .catalog_identity import normalize_catalog_code, strip_redundant_catalog_code
from .config import UPLOAD_DIR, WEB_ROOT


try:
    hashlib.md5(usedforsecurity=False)
except TypeError:
    def _compatible_md5(value=b"", **_):
        return hashlib.md5(value)

    pdfdoc.md5 = _compatible_md5
    reportlab_utils.md5 = _compatible_md5


LOGGER = logging.getLogger(__name__)
# PDF exports intentionally retain the original BOTEN blue document palette.
# The website can evolve independently without changing the appearance of
# already-established customer-facing documents.
BRAND_BLUE = colors.HexColor("#183B56")
ACCENT_BLUE = colors.HexColor("#2E75B6")
LIGHT_BLUE = colors.HexColor("#EAF2F8")
TEXT_MAIN = colors.HexColor("#1A1A1A")
TEXT_GRAY = colors.HexColor("#666666")
BORDER_GRAY = colors.HexColor("#E5E7EB")
LIGHT_GRAY = colors.HexColor("#F7F8FA")
COMPANY_NAME = "BOTEN TESTING EQUIPMENT SUZHOU CO., LTD."
COMPANY_NAMES = {"zh": "博特恩检测设备（苏州）有限公司", "en": COMPANY_NAME}
WEBSITE = "www.boten-diesel.com"
COMPANY_ADDRESSES = {
    "zh": "江苏省昆山开发区马塘路108号",
    "en": "No.108 Matang Road, Kunshan Development Zone\nSuzhou, Jiangsu, China 215333",
}
PDF_TIMEZONE = ZoneInfo("Asia/Shanghai")
LOGO_PATH = WEB_ROOT / "tb" / "site" / "BOTEN.png"


def _register_font() -> str:
    bundled_font = WEB_ROOT / "assets" / "fonts" / "harmonyos-sans" / "HarmonyOS_Sans_SC.ttf"
    candidates = [
        os.getenv("BOTEN_PDF_FONT_PATH", "").strip(), str(bundled_font),
        r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    ]
    for candidate in candidates:
        if not candidate or not Path(candidate).is_file():
            continue
        try:
            pdfmetrics.registerFont(TTFont("BotenCJK", candidate, subfontIndex=0))
            return "BotenCJK"
        except Exception:
            continue
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    return "STSong-Light"


FONT_NAME = _register_font()
PDF_COPY = {
    "zh": {
        "configuration_title": "配置清单", "inquiry_title": "询价单", "quote_title": "报价单",
        "customer_info": "客户信息", "salesperson_info": "报价人", "document_info": "文档信息",
        "name": "姓名", "email": "邮箱", "phone": "电话", "subject": "报价主题",
        "status": "状态", "created": "创建时间", "valid_until": "有效期", "currency": "报价货币",
        "note": "备注", "no_note": "无备注", "file_code": "文件编码", "generated": "生成时间",
        "device": "设备", "model": "设备型号", "device_name": "设备名称", "appearance": "外观颜色",
        "motor": "电机配置", "power": "电源配置", "channel": "通道配置",
        "device_basics": "设备基本信息", "device_base_config": "设备基础配置", "power_fee": "基础供电费用", "standalone_kits": "单独选购套件", "base_price": "设备基础价格", "basic_configuration": "基础配置", "optional_configuration": "可选配置",
        "tools": "维修工具", "accessories": "设备附件", "other": "其他项目",
        "number": "序号", "item_code": "编号", "item_name": "名称", "quantity": "数量", "unit_price": "单价", "image": "图片",
        "subtotal": "小计", "group_subtotal": "分组小计", "total": "合计", "unavailable": "已失效",
        "empty": "暂无配置项目", "page": "第 {current} / {total} 页",
        "draft": "草稿", "sent": "已发送", "archived": "已归档",
    },
    "en": {
        "configuration_title": "Configuration List", "inquiry_title": "Inquiry", "quote_title": "Price List",
        "customer_info": "Customer", "salesperson_info": "Prepared By", "document_info": "Document Information",
        "name": "Name", "email": "Email", "phone": "Phone", "subject": "Quotation Subject",
        "status": "Status", "created": "Created", "valid_until": "Valid Until", "currency": "Currency",
        "note": "Note", "no_note": "No note", "file_code": "Document Code", "generated": "Generated",
        "device": "Device", "model": "Model", "device_name": "Device Name", "appearance": "Appearance",
        "motor": "Motor", "power": "Power Supply", "channel": "Channels",
        "device_basics": "Basic Device Information", "device_base_config": "Base Device Configuration", "power_fee": "Base Power Charge", "standalone_kits": "Test Kits Only", "base_price": "Device Base Price", "basic_configuration": "Basic Configuration", "optional_configuration": "Optional Configuration",
        "tools": "Service Tools", "accessories": "Accessories", "other": "Other Items",
        "number": "No.", "item_code": "Part No.", "item_name": "Name", "quantity": "Qty", "unit_price": "Unit Price", "image": "Image",
        "subtotal": "Subtotal", "group_subtotal": "Group Subtotal", "total": "Total", "unavailable": "Unavailable",
        "empty": "No configuration items", "page": "Page {current} / {total}",
        "draft": "Draft", "sent": "Sent", "archived": "Archived",
    },
}


@dataclass
class PdfDocumentContext:
    kind: str
    language: str = "zh"
    code: str = ""
    customer: Optional[Dict[str, Any]] = None
    salesperson: Optional[Dict[str, Any]] = None
    subject: str = ""
    note: str = ""
    currency: str = ""
    status: str = ""
    created_at: str = ""
    valid_until: str = ""
    generated_at: str = ""
    is_share: bool = False
    extra_fields: Optional[List[Tuple[str, Any]]] = None
    layout: str = "text"
    prices_omitted: bool = False
    image_cache: Dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.kind = self.kind if self.kind in ("configuration", "inquiry", "quote") else "configuration"
        self.language = "en" if self.language == "en" else "zh"
        self.customer = dict(self.customer or {})
        self.salesperson = dict(self.salesperson or {})
        self.extra_fields = list(self.extra_fields or [])
        if not self.generated_at:
            self.generated_at = pdf_generated_at()


def pdf_generated_at(moment: Optional[datetime] = None) -> str:
    current = moment or datetime.now(PDF_TIMEZONE)
    if current.tzinfo is None:
        current = current.replace(tzinfo=PDF_TIMEZONE)
    return current.astimezone(PDF_TIMEZONE).strftime("%Y-%m-%d %H:%M:%S")


def _business_timestamp(value: Any) -> str:
    text = _clean(value)
    if not text:
        return ""
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
        # SQLite CURRENT_TIMESTAMP stores naive UTC values.
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        return pdf_generated_at(moment)
    except ValueError:
        return text


def temporary_configuration_code(moment: Optional[datetime] = None, token: str = "") -> str:
    current = moment or datetime.now(PDF_TIMEZONE)
    if current.tzinfo is None:
        current = current.replace(tzinfo=PDF_TIMEZONE)
    suffix = (token or uuid.uuid4().hex[:4]).upper()[:4]
    return "CFG-{}-{}".format(current.astimezone(PDF_TIMEZONE).strftime("%Y%m%d-%H%M%S"), suffix)


def _language(value: Any) -> str:
    return "en" if value == "en" else "zh"


def _clean(value: Any) -> str:
    return str(value or "").strip()


def _is_configured(value: Any) -> bool:
    text = _clean(value)
    return bool(text) and text.casefold() not in {"-", "none", "not configured", "unconfigured", "未配置", "无"}


def _safe_int(value: Any, fallback: int = 0) -> int:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return fallback


def _positive_quantity(value: Any, fallback: int = 1) -> int:
    """Keep legacy missing quantities compatible, but never revive explicit invalid rows."""
    if value is None or str(value).strip() == "":
        return fallback
    return max(0, _safe_int(value, 0))


def _safe_money(value: Any) -> float:
    try:
        return max(0.0, float(value or 0))
    except (TypeError, ValueError):
        return 0.0


def _money_round(value: Any) -> float:
    """Round a major-unit amount to cents with ROUND_HALF_UP."""
    try:
        return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, TypeError, ValueError):
        return _safe_money(value)


class _EmphasizedParagraph(Paragraph):
    """Embolden embedded CJK glyphs without modifying the licensed font file."""

    def draw(self):
        self.canv.saveState()
        self.canv.setStrokeColor(self.style.textColor)
        self.canv.setLineWidth(0.25)
        self.canv._code.append("BT 2 Tr ET")
        try:
            super().draw()
        finally:
            self.canv.restoreState()


def _paragraph(value: Any, style: ParagraphStyle, empty: str = "-") -> Paragraph:
    text = escape(_clean(value)).replace("\n", "<br/>")
    paragraph_type = _EmphasizedParagraph if style.name in ("BotenSection", "BotenTitle") else Paragraph
    return paragraph_type(text or escape(empty), style)


def _styles() -> Dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle("BotenTitle", parent=base["Title"], fontName=FONT_NAME, fontSize=21, leading=27, textColor=TEXT_MAIN, alignment=TA_LEFT, spaceAfter=5 * mm),
        "card_title": ParagraphStyle("BotenCardTitle", parent=base["BodyText"], fontName=FONT_NAME, fontSize=8.2, leading=11, textColor=BRAND_BLUE),
        "card_label": ParagraphStyle("BotenCardLabel", parent=base["BodyText"], fontName=FONT_NAME, fontSize=7.5, leading=10, textColor=TEXT_GRAY),
        "card_value": ParagraphStyle("BotenCardValue", parent=base["BodyText"], fontName=FONT_NAME, fontSize=8.7, leading=12, textColor=TEXT_MAIN),
        "section": ParagraphStyle("BotenSection", parent=base["Heading2"], fontName=FONT_NAME, fontSize=12, leading=16, textColor=colors.white, alignment=TA_LEFT),
        "subsection": ParagraphStyle("BotenSubsection", parent=base["Heading3"], fontName=FONT_NAME, fontSize=9, leading=12, textColor=BRAND_BLUE),
        "body": ParagraphStyle("BotenBody", parent=base["BodyText"], fontName=FONT_NAME, fontSize=8.5, leading=12, textColor=TEXT_MAIN),
        "header": ParagraphStyle("BotenHeader", parent=base["BodyText"], fontName=FONT_NAME, fontSize=8, leading=11, textColor=TEXT_MAIN),
        "money": ParagraphStyle("BotenMoney", parent=base["BodyText"], fontName=FONT_NAME, fontSize=8.5, leading=12, textColor=TEXT_MAIN, alignment=TA_RIGHT),
        "total": ParagraphStyle("BotenTotal", parent=base["Heading2"], fontName=FONT_NAME, fontSize=14, leading=18, alignment=TA_RIGHT, textColor=BRAND_BLUE),
        "total_label": ParagraphStyle("BotenTotalLabel", parent=base["BodyText"], fontName=FONT_NAME, fontSize=10, leading=14, textColor=colors.white),
        "total_money": ParagraphStyle("BotenTotalMoney", parent=base["BodyText"], fontName=FONT_NAME, fontSize=11, leading=14, textColor=colors.white, alignment=TA_RIGHT),
    }


def _title_for(context: PdfDocumentContext) -> str:
    return PDF_COPY[context.language]["{}_title".format(context.kind)]


def _party_values(party: Dict[str, Any], copy: Dict[str, str]) -> List[Tuple[str, str]]:
    return [
        (copy["name"], _clean(party.get("display_name") or party.get("name"))),
        (copy["email"], _clean(party.get("email"))),
        (copy["phone"], _clean(party.get("phone"))),
    ]


def _info_card(title: str, items: Iterable[Tuple[str, Any]], styles: Dict[str, ParagraphStyle], width: float) -> Optional[Table]:
    visible = [(label, _clean(value)) for label, value in items if _clean(value)]
    if not visible:
        return None
    rows: List[List[Any]] = [[_paragraph(title, styles["card_title"], ""), ""]]
    for label, value in visible:
        rows.append([_paragraph(label, styles["card_label"], ""), _paragraph(value, styles["card_value"], "")])
    card = Table(rows, colWidths=[25 * mm, max(width - 25 * mm, 10 * mm)], hAlign="LEFT")
    card.setStyle(TableStyle([
        ("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 0), (-1, 0), LIGHT_BLUE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, ACCENT_BLUE), ("BOX", (0, 0), (-1, -1), 0.6, BORDER_GRAY),
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7), ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    return card


def _card_row(left: Optional[Table], right: Optional[Table]) -> Optional[Table]:
    if not left and not right:
        return None
    if left and right:
        row = Table([[left, "", right]], colWidths=[82 * mm, 6 * mm, 82 * mm], hAlign="LEFT")
    else:
        row = Table([[left or right]], colWidths=[170 * mm], hAlign="LEFT")
    row.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    return row


def _note_card(title: str, value: str, styles: Dict[str, ParagraphStyle], width: float) -> Table:
    card = Table([
        [_paragraph(title, styles["card_title"], "")],
        [_paragraph(value, styles["card_value"], "")],
    ], colWidths=[width], hAlign="LEFT")
    card.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), LIGHT_BLUE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, ACCENT_BLUE),
        ("BOX", (0, 0), (-1, -1), 0.6, BORDER_GRAY),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    return card


def _status_label(value: Any, language: str) -> str:
    text = _clean(value)
    return PDF_COPY[language].get(text, text)


def _intro_story(context: PdfDocumentContext, styles: Dict[str, ParagraphStyle]) -> List[Any]:
    copy = PDF_COPY[context.language]
    story: List[Any] = [_paragraph(_title_for(context), styles["title"])]
    if context.prices_omitted:
        story.append(_paragraph("Prices omitted" if context.language == "en" else "无价格版本", styles["body"]))
    customer_values = _party_values(context.customer or {}, copy)
    if context.kind == "quote":
        party = context.customer or {}
        customer_values = [(copy["name"], party.get("display_name") or "-"),
                           (copy["phone"], party.get("phone") or "-"),
                           (copy["email"], party.get("email") or "-"),
                           ("地址" if context.language == "zh" else "Address", party.get("address") or "-")]
    customer_heading = ("分享人" if context.language == "zh" else "Shared by") if context.kind == "configuration" and context.is_share else copy["customer_info"]
    customer_card = _info_card(customer_heading, customer_values, styles, 82 * mm)
    salesperson_card = _info_card(copy["salesperson_info"], _party_values(context.salesperson or {}, copy), styles, 82 * mm) if context.kind == "quote" else None
    configuration_note_card = _note_card(
        "配置备注" if context.language == "zh" else "Configuration Note",
        context.note or copy["no_note"],
        styles,
        82 * mm,
    ) if context.kind == "configuration" and (context.is_share or context.note) else None
    party_row = _card_row(customer_card, salesperson_card or configuration_note_card)
    if party_row:
        story.extend([party_row, Spacer(1, 3 * mm)])
    details: List[Tuple[str, Any]] = []
    if context.kind == "quote":
        details.extend([(copy["subject"], context.subject), (copy["currency"], context.currency), (copy["status"], _status_label(context.status, context.language)), (copy["created"], context.created_at), (copy["valid_until"], context.valid_until)])
    elif context.kind == "inquiry":
        details.extend([(copy["status"], context.status), (copy["created"], context.created_at)])
    details.extend(context.extra_fields or [])
    detail_card = _info_card(copy["document_info"], details, styles, 170 * mm)
    if detail_card and context.kind not in ("inquiry", "quote"):
        story.extend([detail_card, Spacer(1, 3 * mm)])
    if context.kind == "inquiry":
        story.extend([_note_card(copy["note"], context.note or copy["no_note"], styles, 170 * mm), Spacer(1, 2 * mm)])
    return story


def _load_logo() -> ImageReader:
    try:
        if not LOGO_PATH.is_file():
            raise FileNotFoundError(str(LOGO_PATH))
        logo = ImageReader(str(LOGO_PATH))
        logo.getRGBData()  # Validate image data before constructing any pages.
        return logo
    except Exception as error:
        LOGGER.error("BOTEN PDF logo could not be loaded: %s", error)
        raise AccountError("PDF_LOGO_UNAVAILABLE", status_code=503) from error


class _NumberedCanvas(pdf_canvas.Canvas):
    def __init__(self, *args, context: PdfDocumentContext, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states: List[Dict[str, Any]] = []
        self._context = context

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            copy = PDF_COPY[self._context.language]
            self.saveState()
            self.setFont(FONT_NAME, 7.2)
            self.setFillColor(TEXT_GRAY)
            self.drawCentredString(A4[0] / 2, 7.2 * mm, copy["page"].format(current=self._pageNumber, total=total))
            self.restoreState()
            super().showPage()
        super().save()


class _UnifiedDocument(BaseDocTemplate):
    def __init__(self, stream: BytesIO, context: PdfDocumentContext):
        header_style = ParagraphStyle("CompanyHeader", fontName=FONT_NAME, fontSize=7.5, leading=10, textColor=TEXT_MAIN, alignment=TA_RIGHT)
        self.company_header = Paragraph("<br/>".join(escape(value).replace("\n", "<br/>") for value in (COMPANY_NAMES[context.language], COMPANY_ADDRESSES[context.language], WEBSITE)), header_style)
        self.header_width = 125 * mm
        _, self.header_height = self.company_header.wrap(self.header_width, A4[1])
        self.header_bottom = A4[1] - 9 * mm - max(self.header_height, 10 * mm)
        super().__init__(stream, pagesize=A4, rightMargin=15 * mm, leftMargin=15 * mm, topMargin=A4[1] - self.header_bottom + 8 * mm, bottomMargin=20 * mm, title=_title_for(context), author="BOTEN")
        self.context = context
        self.logo = _load_logo()
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height, id="content")
        self.addPageTemplates(PageTemplate(id="boten", frames=[frame], onPage=self._draw_page))

    def _draw_page(self, canvas, document) -> None:
        copy = PDF_COPY[self.context.language]
        canvas.saveState()
        source_width, source_height = self.logo.getSize()
        scale = min((38 * mm) / source_width, (10 * mm) / source_height)
        canvas.drawImage(self.logo, self.leftMargin, A4[1] - 9 * mm - source_height * scale, width=source_width * scale, height=source_height * scale, preserveAspectRatio=True, mask="auto")
        self.company_header.drawOn(canvas, A4[0] - self.rightMargin - self.header_width, A4[1] - 9 * mm - self.header_height)
        canvas.setStrokeColor(ACCENT_BLUE)
        canvas.setLineWidth(0.8)
        canvas.line(self.leftMargin, self.header_bottom - 3 * mm, A4[0] - self.rightMargin, self.header_bottom - 3 * mm)
        canvas.setStrokeColor(BORDER_GRAY)
        canvas.setLineWidth(0.6)
        canvas.line(self.leftMargin, 14 * mm, A4[0] - self.rightMargin, 14 * mm)
        canvas.setFont(FONT_NAME, 7.1)
        canvas.setFillColor(TEXT_GRAY)
        # Independent columns leave the centered page counter unobstructed.
        code = self.context.code or ""
        code_size = min(7.1, 7.1 * (74 * mm) / max(pdfmetrics.stringWidth(code, FONT_NAME, 7.1), 1))
        canvas.setFont(FONT_NAME, code_size)
        canvas.drawString(self.leftMargin, 7.2 * mm, code)
        canvas.setFont(FONT_NAME, 7.1)
        created_label, exported_label = ("创建时间", "PDF导出时间") if self.context.language == "zh" else ("Created", "PDF exported")
        created_time = _business_timestamp(self.context.created_at) if self.context.created_at else "-"
        canvas.drawRightString(A4[0] - self.rightMargin, 10 * mm, f"{created_label}: {created_time}")
        canvas.drawRightString(A4[0] - self.rightMargin, 6 * mm, f"{exported_label}: {self.context.generated_at}")
        canvas.restoreState()


def _build_document(context: PdfDocumentContext, story: Sequence[Any]) -> bytes:
    stream = BytesIO()
    document = _UnifiedDocument(stream, context)
    document.build(list(story), canvasmaker=lambda *args, **kwargs: _NumberedCanvas(*args, context=context, **kwargs))
    return stream.getvalue()


def _summary_table(items: Iterable[Tuple[str, Any]], styles: Dict[str, ParagraphStyle], title: str, *, image: Optional[PdfImage] = None) -> Optional[Table]:
    visible = [(label, _clean(value)) for label, value in items if _is_configured(value)]
    if not visible:
        return None
    rows = [[_paragraph(label, styles["card_label"], ""), _paragraph(value, styles["card_value"], "")] for label, value in visible]
    widths = [34 * mm, 136 * mm]
    image_style = []
    if image is not None:
        for row in rows:
            row.append("")
        rows[0][-1] = image
        image_style = [
            ("SPAN", (2, 1), (2, min(5, len(rows)))),
            ("ALIGN", (2, 1), (2, 1), "CENTER"),
            ("VALIGN", (2, 1), (2, 1), "MIDDLE"),
        ]
        widths = [34 * mm, 96 * mm, 40 * mm]
    rows.insert(0, [_paragraph(title, styles["subsection"])] + [""] * (len(widths) - 1))
    table = Table(rows, colWidths=widths, hAlign="LEFT", repeatRows=1)
    table.setStyle(TableStyle([
        ("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 0), (-1, 0), LIGHT_BLUE), ("BOX", (0, 0), (-1, -1), 0.5, BORDER_GRAY),
        ("INNERGRID", (0, 0), (-1, -1), 0.35, BORDER_GRAY), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7), ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ] + image_style))
    return table


def _table_style(right_columns: Sequence[int] = (), title_row: bool = False) -> TableStyle:
    header_row = 1 if title_row else 0
    commands: List[Tuple[Any, ...]] = [
        ("BACKGROUND", (0, header_row), (-1, header_row), LIGHT_GRAY), ("TEXTCOLOR", (0, header_row), (-1, header_row), TEXT_MAIN),
        ("BOX", (0, 0), (-1, -1), 0.5, BORDER_GRAY), ("INNERGRID", (0, header_row), (-1, -1), 0.3, BORDER_GRAY),
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if title_row:
        commands.extend([("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 0), (-1, 0), LIGHT_BLUE), ("TEXTCOLOR", (0, 0), (-1, 0), BRAND_BLUE), ("LINEBELOW", (0, 0), (-1, 0), 0.8, ACCENT_BLUE)])
    for column in right_columns:
        commands.append(("ALIGN", (column, header_row + 1), (column, -1), "RIGHT"))
    return TableStyle(commands)


def _display_item_name(item: Dict[str, Any], language: str) -> str:
    raw_code = _clean(item.get("code") or item.get("id"))
    code = normalize_catalog_code(raw_code)
    name = strip_redundant_catalog_code(item.get("name") or item.get("display_name"), code, (raw_code,))
    label = name or "-"
    availability = _clean(item.get("availability"))
    if availability and availability not in ("active", "available"):
        label = "{} ({})".format(label, PDF_COPY[language]["unavailable"])
    return label


def _display_item_code(item: Dict[str, Any]) -> str:
    return normalize_catalog_code(_clean(item.get("code") or item.get("id"))) or "-"


def _sort_value(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 2147483647


def _sorted_categories(snapshot: Dict[str, Any]) -> List[Dict[str, Any]]:
    indexed = list(enumerate(snapshot.get("categories") or []))
    indexed.sort(key=lambda pair: (_sort_value(pair[1].get("sort_order")), pair[0]))
    return [category for _, category in indexed]


def _sorted_options(category: Dict[str, Any]) -> List[Dict[str, Any]]:
    indexed = list(enumerate(category.get("options") or []))
    indexed.sort(key=lambda pair: (_sort_value(pair[1].get("sort_order")), _clean(pair[1].get("code") or pair[1].get("id")), pair[0]))
    return [option for _, option in indexed]


def _selected_single(snapshot: Dict[str, Any], category_id: str) -> str:
    category = next((item for item in snapshot.get("categories") or [] if item.get("id") == category_id), None)
    option = (category.get("options") or [None])[0] if category else None
    return _clean((option or {}).get("name") or (option or {}).get("code"))


def _section_heading(text: str, styles: Dict[str, ParagraphStyle]) -> Table:
    table = Table([[_paragraph(text, styles["section"], "")]], colWidths=[170 * mm], hAlign="LEFT")
    table.keepWithNext = True
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), BRAND_BLUE), ("LEFTPADDING", (0, 0), (-1, -1), 7), ("RIGHTPADDING", (0, 0), (-1, -1), 7), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    return table


def _pdf_image_content(reference: str, cache: Dict[str, Any]):
    """Resolve and validate local image bytes; shared by fallback and rendering."""
    reference = _clean(reference)
    if not reference:
        return None
    if reference not in cache:
        cache[reference] = None
        try:
            parsed = urlsplit(reference)
            decoded = unquote(parsed.path)
            if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment or "\\" in decoded or len(decoded) > 512:
                raise ValueError("Unsafe image reference")
            if decoded.startswith("/api/v1/media/"):
                filename = decoded.rsplit("/", 1)[-1]
                if not re.fullmatch(r"[a-f0-9]{32}\.(?:jpg|png|webp)", filename):
                    raise ValueError("Unsupported media reference")
                path = UPLOAD_DIR / filename
                root = UPLOAD_DIR
            else:
                relative = decoded.lstrip("/")
                if not relative.startswith(("tb/", "assets/", "images/")):
                    raise ValueError("Unsupported static reference")
                path = WEB_ROOT / relative
                root = WEB_ROOT
            if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink() or not path.is_file() or path.stat().st_size > 8 * 1024 * 1024:
                raise ValueError("Image unavailable")
            with PillowImage.open(path) as image:
                if image.width * image.height > 80_000_000:
                    raise ValueError("Image too large")
                image.thumbnail((256, 256))
                converted = image.convert("RGBA" if image.mode in ("RGBA", "LA", "P") else "RGB")
                content = BytesIO()
                converted.save(content, format="PNG")
                cache[reference] = (content.getvalue(), converted.width, converted.height)
        except (OSError, ValueError, UnidentifiedImageError, PillowImage.DecompressionBombError):
            pass
    return cache[reference]


def _pdf_thumbnail(item: Dict[str, Any], cache: Dict[str, Any], styles: Dict[str, ParagraphStyle], max_size: float = 20 * mm):
    resolved = _pdf_image_content(item.get("image_path") or item.get("image"), cache)
    if resolved is None:
        return _paragraph("—", styles["body"])
    content, width, height = resolved
    scale = min(max_size / width, max_size / height)
    return PdfImage(BytesIO(content), width=width * scale, height=height * scale)


def _item_table(title: Optional[str], items: Sequence[Dict[str, Any]], styles: Dict[str, ParagraphStyle], language: str, currency: str = "", include_prices: bool = False, start_index: int = 1, grand_total: Optional[float] = None, primary_group: bool = False, *, layout: str = "text", image_cache: Optional[Dict[str, Any]] = None) -> Tuple[Table, float]:
    copy = PDF_COPY[language]
    headers = [copy["number"], copy["item_code"], copy["item_name"], copy["quantity"]]
    widths = [12 * mm, 30 * mm, 108 * mm, 20 * mm]
    right_columns = [3]
    if include_prices:
        headers.extend([copy["unit_price"], copy["subtotal"]])
        widths = [10 * mm, 26 * mm, 64 * mm, 15 * mm, 27.5 * mm, 27.5 * mm]
        right_columns = [3, 4, 5]
    illustrated = layout == "illustrated"
    if illustrated:
        headers.append(copy["image"])
        widths = [value * mm for value in ([10, 22, 43, 12, 26, 33, 24] if include_prices else [12, 28, 86, 20, 24])]
    rows: List[List[Any]] = []
    if title is not None:
        rows.append([_paragraph(title, styles["section" if primary_group else "subsection"], "")] + [""] * (len(headers) - 1))
    rows.append([_paragraph(label, styles["header"], "") for label in headers])
    subtotal = 0.0
    visible_items = [item for item in items if _positive_quantity(item.get("quantity")) > 0]
    for offset, item in enumerate(visible_items):
        quantity = _positive_quantity(item.get("quantity"))
        row: List[Any] = [_paragraph(start_index + offset, styles["body"]), _paragraph(_display_item_code(item), styles["body"]), _paragraph(_display_item_name(item, language), styles["body"]), _paragraph(quantity, styles["money"])]
        if include_prices:
            price = line_price(item)
            line_total = _money_round(price * quantity)
            subtotal = _money_round(subtotal + line_total)
            pending = bool(item.get('price_pending')) and price == 0
            pending_label = 'Pending' if language == 'en' else '待报价'
            row.extend([_paragraph(pending_label if pending else "{} {:,.2f}".format(currency, price), styles["money"]), _paragraph(pending_label if pending else "{} {:,.2f}".format(currency, line_total), styles["money"])])
        if illustrated:
            row.append(_pdf_thumbnail(item, image_cache if image_cache is not None else {}, styles))
        rows.append(row)
    if include_prices:
        if grand_total is not None:
            total_value = grand_total if isinstance(grand_total, str) else "{} {:,.2f}".format(currency, grand_total)
            total_row = ["", _paragraph(copy["total"], styles["total_label"]), "", "", "", _paragraph(total_value, styles["total_money"])]
            if illustrated:
                total_row.append("")
            rows.append(total_row)
    has_title = title is not None
    table = Table(rows, colWidths=widths, repeatRows=2 if has_title else 1, hAlign="LEFT", splitByRow=1)
    table.setStyle(_table_style(right_columns=right_columns, title_row=has_title))
    if primary_group:
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), BRAND_BLUE),
            ("LEFTPADDING", (0, 0), (-1, 0), 7),
            ("TOPPADDING", (0, 0), (-1, 0), 6),
            ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
            ("LINEBELOW", (0, 0), (-1, 0), 1, ACCENT_BLUE),
        ]))
    if include_prices:
        if grand_total is not None:
            table.setStyle(TableStyle([
                ("BACKGROUND", (0, -1), (-1, -1), BRAND_BLUE),
                ("LINEABOVE", (0, -1), (-1, -1), 1, ACCENT_BLUE),
                ("SPAN", (1, -1), (4, -1)),
                ("NOSPLIT", (0, -2), (-1, -1)),
            ]))
    return table, subtotal


def _guarded_table(table: Table, keep_whole: bool) -> List[Any]:
    # Tables split naturally; only the final data row and total stay together.
    return [table]


def _append_module(story: List[Any], content: Sequence[Any]) -> None:
    while story and isinstance(story[-1], Spacer):
        story.pop()
    story.extend([Spacer(1, 12), *content])


def _device_story(snapshot: Dict[str, Any], device_index: int, styles: Dict[str, ParagraphStyle], context: PdfDocumentContext) -> List[Any]:
    language = context.language
    copy = PDF_COPY[language]
    product = snapshot.get("product") or {}
    color = snapshot.get("color") or {}
    model = _clean(product.get("name") or product.get("id"))
    name = _clean(product.get("title_name"))
    heading = "{} {} - {}".format(copy["device"], device_index, " - ".join(part for part in (model, name) if part) or "-")
    summary = _summary_table([(copy["appearance"], color.get("label") or color.get("code")), (copy["motor"], _selected_single(snapshot, "motor")), (copy["power"], _selected_single(snapshot, "voltage") or _selected_single(snapshot, "power")), (copy["channel"], _selected_single(snapshot, "channel"))], styles, copy["device_basics"])
    content: List[Any] = [_section_heading(heading, styles)]
    if summary:
        content.extend([summary, Spacer(1, 2 * mm)])
    if context.layout == "illustrated":
        device_item = dict(product, code=product.get("name") or product.get("id"),
                           name=product.get("title_name") or product.get("name"), quantity=1,
                           image_path=product.get("image_path") or color.get("image_path"))
        device_table, _ = _item_table(copy["device"], [device_item], styles, language,
                                      layout=context.layout, image_cache=context.image_cache)
        content.extend([device_table, Spacer(1, 2 * mm)])
    for category in _sorted_categories(snapshot):
        if category.get("id") in {"motor", "voltage", "power", "channel"}:
            continue
        options = [option for option in _sorted_options(category) if _positive_quantity(option.get("quantity")) > 0]
        if not options:
            continue
        title = _clean(category.get("name") or category.get("id")) or copy["optional_configuration"]
        normalized = [dict(option, quantity=_positive_quantity(option.get("quantity"))) for option in options]
        table, _ = _item_table(title, normalized, styles, language, layout=context.layout, image_cache=context.image_cache)
        content.extend([table, Spacer(1, 2 * mm)])
    return content


def _canonical_entries(entries: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    ranks = {"device_config": 0, "standalone_kit": 1, "tool": 2, "accessory": 3}
    indexed = list(enumerate(entries))
    def key(pair: Tuple[int, Dict[str, Any]]) -> Tuple[Any, ...]:
        index, entry = pair
        item_type = _clean(entry.get("item_type"))
        snapshot = entry.get("snapshot") or {}
        if item_type == "device_config":
            return (0, _sort_value(entry.get("sort_order", index)), index)
        return (ranks.get(item_type, 4), _clean(snapshot.get('product_id')) if item_type == 'standalone_kit' else '', _sort_value(snapshot.get("category_sort_order", snapshot.get("catalog_category_sort_order"))), _sort_value(snapshot.get("sort_order", snapshot.get("catalog_sort_order"))), catalog_code_key(snapshot.get("code")), catalog_code_key(snapshot.get("sort_name") or snapshot.get("name")), index)
    indexed.sort(key=key)
    return [dict(entry) for _, entry in indexed]


def _aggregate_entries(entries: Sequence[Dict[str, Any]], item_type: str) -> List[Dict[str, Any]]:
    aggregated: Dict[str, Dict[str, Any]] = {}
    for entry in entries:
        if _clean(entry.get("item_type")) != item_type:
            continue
        snapshot = dict(entry.get("snapshot") or {})
        identity = _clean(entry.get("source_id") or snapshot.get("id") or snapshot.get("code") or snapshot.get("name"))
        key = identity.casefold() or uuid.uuid4().hex
        quantity = _positive_quantity(entry.get("quantity", snapshot.get("quantity")))
        if quantity <= 0:
            continue
        if key in aggregated:
            aggregated[key]["quantity"] += quantity
        else:
            snapshot["quantity"] = quantity
            aggregated[key] = snapshot
    return list(aggregated.values())


def _commerce_story(entries: Sequence[Dict[str, Any]], context: PdfDocumentContext) -> List[Any]:
    styles = _styles()
    copy = PDF_COPY[context.language]
    story = _intro_story(context, styles)
    canonical = _canonical_entries(entries)
    devices = [entry for entry in canonical if entry.get("item_type") == "device_config" and _positive_quantity(entry.get("quantity")) > 0]
    for index, entry in enumerate(devices, start=1):
        _append_module(story, _device_story(entry.get("snapshot") or {}, index, styles, context))
    kits = [entry for entry in canonical if entry.get('item_type') == 'standalone_kit' and _positive_quantity(entry.get('quantity')) > 0]
    groups = {}
    for entry in kits:
        snapshot = dict(entry.get('snapshot') or {})
        key = (snapshot.get('product_id'), snapshot.get('category_id'))
        snapshot['quantity'] = _positive_quantity(entry.get('quantity'))
        groups.setdefault(key, []).append(snapshot)
    for items in groups.values():
        first = items[0]
        title = ('For {} · {}' if context.language == 'en' else '适用于 {} 机型 · {}').format(_clean(first.get('product_model')), _clean(first.get('category_name')))
        table, _ = _item_table(title, items, styles, context.language, layout=context.layout, image_cache=context.image_cache)
        _append_module(story, [_section_heading(copy["standalone_kits"], styles), table])
    for item_type, title_key in (("tool", "tools"), ("accessory", "accessories")):
        items = _aggregate_entries(canonical, item_type)
        if not items:
            continue
        table, _ = _item_table(copy[title_key], items, styles, context.language, primary_group=True, layout=context.layout, image_cache=context.image_cache)
        _append_module(story, [table])
    unknown = []
    for entry in canonical:
        if entry.get("item_type") in ("device_config", "standalone_kit", "tool", "accessory"):
            continue
        item = dict(entry.get("snapshot") or {})
        item.setdefault("name", entry.get("display_name") or entry.get("source_id") or copy["other"])
        item["quantity"] = _positive_quantity(entry.get("quantity"))
        if item["quantity"] <= 0:
            continue
        item["availability"] = "snapshot_only"
        unknown.append(item)
    if unknown:
        table, _ = _item_table(copy["other"], unknown, styles, context.language, layout=context.layout, image_cache=context.image_cache)
        _append_module(story, [table])
    has_visible_content = bool(devices or kits or _aggregate_entries(canonical, "tool") or _aggregate_entries(canonical, "accessory") or unknown)
    if not has_visible_content:
        story.append(_paragraph(copy["empty"], styles["body"]))
    return story


def _reference_code(reference: str) -> str:
    text = _clean(reference)
    return text.rsplit(":", 1)[-1].strip() if ":" in text else text


def configuration_pdf(snapshot: Dict[str, Any], title: str = "", reference: str = "", *, customer: Optional[Dict[str, Any]] = None, lang: str = "zh", document_code: str = "") -> bytes:
    context = PdfDocumentContext(kind="configuration", language=_language(lang), code=document_code or _reference_code(reference) or temporary_configuration_code(), customer=customer or {})
    entry = {"item_type": "device_config", "source_id": "current", "quantity": 1, "snapshot": snapshot}
    return _build_document(context, _commerce_story([entry], context))


def configuration_bundle_pdf(configs: List[Dict[str, Any]], customer: Dict[str, Any], lang: str = "zh", reference: str = "", *, document_code: str = "") -> bytes:
    entries = [{"item_type": "device_config", "source_id": config.get("id") or str(index), "sort_order": index, "quantity": 1, "snapshot": config.get("snapshot") or {}} for index, config in enumerate(configs)]
    context = PdfDocumentContext(kind="configuration", language=_language(lang), code=document_code or _reference_code(reference) or temporary_configuration_code(), customer=customer)
    return _build_document(context, _commerce_story(entries, context))


def commerce_bundle_pdf(entries: List[Dict[str, Any]], customer: Dict[str, Any], lang: str = "zh", reference: str = "", *, include_prices: bool = False, document_metadata: Any = None, document_kind: str = "configuration", document_code: str = "", note: str = "", status: str = "", created_at: str = "", is_share: bool = False, layout: str = "text") -> bytes:
    """Render a canonical configuration or inquiry document without prices."""
    if include_prices:
        raise ValueError("Prices are only permitted in quotation PDFs")
    kind = "inquiry" if document_kind == "inquiry" else "configuration"
    context = PdfDocumentContext(kind=kind, language=_language(lang), code=document_code or _reference_code(reference) or temporary_configuration_code(), customer=customer, note=note, status=status, created_at=created_at, extra_fields=list(document_metadata or []), is_share=is_share, layout=layout)
    return _build_document(context, _commerce_story(entries, context))


def _quote_item_sort(items: Sequence[Dict[str, Any]], *, legacy: bool = False) -> List[Dict[str, Any]]:
    indexed = list(enumerate([
        dict(item, category_sort_order=item.get("category_sort_order", item.get("catalog_category_sort_order")))
        for item in items
    ]))
    ranks = {"product": 0, "option": 1, "surcharge": 1, "standalone_kit": 1, "tool": 2, "accessory": 3}
    if legacy:
        indexed.sort(key=lambda pair: (0 if pair[1].get("kind") in ("product", "option", "surcharge") else ranks.get(_clean(pair[1].get("kind")), 4), _sort_value(pair[1].get("device_sequence")) if pair[1].get("kind") in ("product", "option", "surcharge") else _sort_value(pair[1].get("category_sort_order", pair[1].get("catalog_category_sort_order"))), 0 if pair[1].get("kind") == "product" else 1, _sort_value(pair[1].get("category_sort_order")), _sort_value(pair[1].get("sort_order", pair[1].get("catalog_sort_order"))), _clean(pair[1].get("code")), pair[0]))
        return [dict(item) for _, item in indexed]
    indexed.sort(key=lambda pair: (0 if pair[1].get("kind") in ("product", "option", "surcharge") else ranks.get(_clean(pair[1].get("kind")), 4), _sort_value(pair[1].get("device_sequence")) if pair[1].get("kind") in ("product", "option", "surcharge") else _sort_value(pair[1].get("category_sort_order", pair[1].get("catalog_category_sort_order"))), 0 if pair[1].get("kind") == "product" else 1, _sort_value(pair[1].get("category_sort_order")), _sort_value(pair[1].get("sort_order", pair[1].get("catalog_sort_order"))), catalog_code_key(pair[1].get("code")), catalog_code_key(pair[1].get("sort_name") or pair[1].get("name")), pair[0]))
    return [dict(item) for _, item in indexed]


def _aggregate_quote_items(items: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    aggregated: Dict[Tuple[str, float, bool], Dict[str, Any]] = {}
    for item in items:
        quantity = _positive_quantity(item.get("quantity"))
        if quantity <= 0:
            continue
        identity = _clean(item.get("source_id") or item.get("id") or item.get("code") or item.get("name")).casefold()
        price = line_price(item)
        # Preserve individually rounded amounts when a historical unit price has sub-cent precision.
        if price != _money_round(price):
            identity = ""
        key = (identity or uuid.uuid4().hex, price, bool(item.get("price_pending") and price == 0))
        if key in aggregated:
            aggregated[key]["quantity"] += quantity
        else:
            aggregated[key] = dict(item, quantity=quantity, price=price)
    return list(aggregated.values())


def _quote_groups(items: Sequence[Dict[str, Any]], *, legacy: bool = False) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    visible = list(visible_quote_lines(items))
    devices = {index: {"sequence": number, "product": item, "options": []}
               for index, item, number, _ in visible if number is not None}
    remaining = []
    for _, item, number, parent in visible:
        if number is not None:
            continue
        if parent is not None:
            devices[parent]["options"].append(item)
        else:
            remaining.append(item)
    for device in devices.values():
        device["options"] = _quote_item_sort(device["options"], legacy=legacy)
    remaining = _quote_item_sort(remaining, legacy=legacy)
    tools = [item for item in remaining if item.get("kind") == "tool"]
    accessories = [item for item in remaining if item.get("kind") == "accessory"]
    other = [item for item in remaining if item.get("kind") not in ("tool", "accessory")]
    return sorted(devices.values(), key=lambda group: group["sequence"]), _aggregate_quote_items(tools), _aggregate_quote_items(accessories), other


def _quote_device_story(group: Dict[str, Any], index: int, styles: Dict[str, ParagraphStyle], context: PdfDocumentContext, grand_total: Optional[float] = None) -> Tuple[List[Any], float]:
    copy = PDF_COPY[context.language]
    product = group["product"]
    model = _clean(product.get("code") or product.get("model"))
    name = _clean(product.get("name"))
    heading = "{} {} - {}".format(copy["device"], index, " - ".join(part for part in (model, name) if part) or "-")
    # Field labels belong to the document language, not its currency or the
    # source snapshot's language. Values remain the immutable captured values.
    spec_labels = {"color": copy["appearance"], "motor": copy["motor"], "voltage": copy["power"], "power": copy["power"], "channel": copy["channel"]}
    summary_values = {}
    for spec in product.get("device_specifications") or []:
        if not isinstance(spec, dict) or not _is_configured(spec.get("value")):
            continue
        key = {"power": "voltage", "appearance": "color"}.get(spec.get("key"), spec.get("key"))
        label = _clean(spec_labels.get(key, spec.get("label") or key))
        summary_values.setdefault(key, (label, spec.get("value")))
    total = 0.0
    grouped_options: Dict[str, List[Dict[str, Any]]] = {}
    category_labels: Dict[str, str] = {}
    power_items = []
    for item in group["options"]:
        if item.get("configuration_role") == "base_power" or (item.get("kind") == "surcharge" and item.get("category_id") in {"power", "voltage"}):
            power_items.append(item)
            continue
        category = _clean(item.get("category_name") or item.get("category_label"))
        category = category or (copy["basic_configuration"] if item.get("kind") == "surcharge" else ("Unclassified Options" if context.language == "en" else "未分类配置"))
        key = _clean(item.get("category_id")) or "legacy:{}".format(category)
        category_labels.setdefault(key, category)
        grouped_options.setdefault(key, []).append(item)
    if "voltage" not in summary_values:
        power_values = dict.fromkeys(_clean(item.get("name")) for item in power_items if _is_configured(item.get("name")))
        if power_values:
            summary_values["voltage"] = (copy["power"], " / ".join(power_values))
    specifications = [*summary_values.values(), (copy["quantity"], _positive_quantity(product.get("quantity")))]
    image = _pdf_thumbnail(product, context.image_cache, styles, max_size=30 * mm) if context.layout == "illustrated" else None
    summary = _summary_table(specifications, styles, copy["device_base_config"], image=image if isinstance(image, PdfImage) else None)
    story: List[Any] = [_section_heading(heading, styles), summary]
    if not context.prices_omitted:
        base_items = [dict(product, name=copy["base_price"]), *power_items]
        if len(power_items) == 1:
            base_items[1] = dict(power_items[0], name=copy["power_fee"])
        base_table, total = _item_table(
            None, base_items, styles, context.language, context.currency, True,
            grand_total=grand_total if not grouped_options else None,
        )
        summary.keepWithNext = True
        story.append(base_table)
    story.append(Spacer(1, 2 * mm))
    option_groups = list(grouped_options.items())
    for option_index, (category, options) in enumerate(option_groups):
        final_total = grand_total if option_index == len(option_groups) - 1 else None
        table, subtotal = _item_table(category_labels[category], options, styles, context.language, context.currency, not context.prices_omitted, grand_total=final_total, layout=context.layout, image_cache=context.image_cache)
        story.extend(_guarded_table(table, final_total is not None) + [Spacer(1, 2 * mm)])
        total += subtotal
    return story, total


def quote_pdf(quote: Dict[str, Any], layout: str = "text", *, price_mode: str = "priced") -> bytes:
    language = _language(quote.get("language"))
    currency = quote.get("currency") if quote.get("currency") in ("CNY", "USD") else "CNY"
    quote_id = _clean(quote.get("id"))
    code = pdf_identity("quote", quote.get("quote_number"))
    salesperson = quote.get("quoted_by") or quote.get("sender") or {"display_name": quote.get("display_name"), "email": quote.get("email"), "phone": quote.get("phone")}
    context = PdfDocumentContext(kind="quote", language=language, code=code, customer={"display_name": quote.get("customer_name"), "email": quote.get("customer_email"), "phone": quote.get("customer_phone"), "address": quote.get("customer_address")}, salesperson=salesperson, subject=_clean(quote.get("title")), currency=currency, status=_clean(quote.get("lifecycle_status") or "draft"), created_at=_clean(quote.get("created_at")), valid_until=_clean(quote.get("valid_until")), layout=layout)
    styles = _styles()
    copy = PDF_COPY[language]
    quote_items = quote.get("items") or []
    context.prices_omitted = price_mode == "unpriced"
    if context.prices_omitted:
        context.currency = ""
    story = _intro_story(context, styles)
    custom = [item for item in quote_items if item.get("kind") == "custom" and positive_integer(item.get("quantity", 1))]
    legacy_order = quote.get("lifecycle_status") == "sent" and not any(item.get("catalog_order_version") for item in quote_items)
    devices, tools, accessories, other = _quote_groups([item for item in quote_items if item.get("kind") != "custom"], legacy=legacy_order)
    kit_items = [item for item in other if item.get('kind') == 'standalone_kit']
    other = [item for item in other if item.get('kind') != 'standalone_kit']
    visible_quote_items = [line for group in devices for line in ([group["product"]] + group["options"])] + kit_items + tools + accessories + custom + other
    computed_total = _money_round(sum(
        _money_round(line_price(item) * _positive_quantity(item.get("quantity")))
        for item in visible_quote_items
    ))
    declared_total = _safe_money(quote.get("total_price"))
    grand_total = computed_total if quote.get("items") else declared_total
    if any(item.get('price_pending') and line_price(item) == 0 for item in visible_quote_items):
        grand_total = 'Pending' if language == 'en' else '待报价'
    if context.prices_omitted:
        grand_total = None
    kit_groups = {}
    for item in kit_items:
        model = item.get('device_key') or item.get('device_label') or item.get('device')
        category = item.get('category_id') or item.get('category_name') or item.get('category_name_en')
        kit_groups.setdefault((model, category), []).append(item)
    trailing_groups = []
    for items in kit_groups.values():
        first = items[0]
        title = ('For {} · {}' if language == 'en' else '适用于 {} 机型 · {}').format(_clean(first.get('device_label') or first.get('device') or first.get('device_key')), _clean((first.get('category_name_en') or first.get('category_name')) if language == 'en' else first.get('category_name')))
        trailing_groups.append((items, title, True))
    trailing_groups.extend((items, copy[key], True) for items, key in ((tools, 'tools'), (accessories, 'accessories')) if items)
    if custom:
        trailing_groups.append((custom, "Custom Items" if language == "en" else "自定义项目", True))
    historical_configs = [item for item in other if item.get("kind") in ("option", "surcharge")]
    if historical_configs:
        title = "Historical Configurations (Device Unconfirmed)" if language == "en" else "历史配置（归属待确认）"
        trailing_groups.append((historical_configs, title, True))
        other = [item for item in other if item.get("kind") not in ("option", "surcharge")]
    if other:
        trailing_groups.append((other, copy['other'], True))
    for index, group in enumerate(devices, start=1):
        final_total = grand_total if index == len(devices) and not trailing_groups else None
        device_story, subtotal = _quote_device_story(group, group["sequence"], styles, context, final_total)
        _append_module(story, device_story)
    for group_index, (items, title_key, literal_title) in enumerate(trailing_groups):
        final_total = grand_total if group_index == len(trailing_groups) - 1 else None
        is_kit = items[0].get("kind") == "standalone_kit"
        table, subtotal = _item_table(title_key if literal_title else copy[title_key], items, styles, language, context.currency, not context.prices_omitted, grand_total=final_total, primary_group=not is_kit, layout=context.layout, image_cache=context.image_cache)
        heading = [_section_heading(copy["standalone_kits"], styles)] if is_kit else []
        _append_module(story, heading + _guarded_table(table, final_total is not None))
    if not devices and not trailing_groups:
        story.append(_paragraph(copy["empty"], styles["body"]))
    return _build_document(context, story)
