# pipeline.py
from __future__ import annotations

import base64
import io
import re
from datetime import date
from typing import Any

from pypdf import PdfReader

from .schemas import (
    DecodeRequest,
    DecodeResponse,
    LegalShape,
    RuleDraft,
    RuleDraftOut,
)


_SMALL_NUMBERS = {
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "seventy": 70,
    "eighty": 80,
    "ninety": 90,
}

_MONTHS = (
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
)

_AMOUNT_WORD_PATTERN = re.compile(
    r"\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|"
    r"fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|"
    r"seventy|eighty|ninety|hundred|thousand|lakh|lac|crore|and|-|\s)+\s+rupees?\b",
    flags=re.IGNORECASE,
)

_LIST_ITEM_PATTERN = re.compile(r"\(([a-z])\)\s+(.*?)(?=(?:\([a-z]\)\s+)|$)", flags=re.IGNORECASE | re.DOTALL)


def _clean_text(text: str) -> str:
    text = text.replace("\u00a0", " ")
    text = text.replace("\r", "\n")
    text = re.sub(r"Item numberSpacerProvision text", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"(?<=\d)\[(?:\d+|[A-Za-z]+)\]", "", text)
    text = re.sub(r"\[(?:\d+|[A-Za-z]+)\]", " ", text)
    text = re.sub(r"\(\s*\d+\s*\)", " ", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{2,}", "\n\n", text)
    return text.strip()


def _words_to_number(words: str) -> int | None:
    tokens = [t for t in re.split(r"\s+", words.lower().replace("-", " ").strip()) if t]
    if not tokens:
        return None

    total = 0
    current = 0
    seen = False

    for t in tokens:
        if t == "and":
            continue
        if t in _SMALL_NUMBERS:
            current += _SMALL_NUMBERS[t]
            seen = True
            continue
        if t == "hundred":
            current = max(current, 1) * 100
            seen = True
            continue
        if t == "thousand":
            total += max(current, 1) * 1_000
            current = 0
            seen = True
            continue
        if t in ("lakh", "lac"):
            total += max(current, 1) * 100_000
            current = 0
            seen = True
            continue
        if t == "crore":
            total += max(current, 1) * 10_000_000
            current = 0
            seen = True
            continue
        return None

    value = total + current
    return value if seen and value > 0 else None


def _extract_pdf_text(base64_data: str) -> str:
    try:
        content = base64.b64decode(base64_data, validate=False)
        reader = PdfReader(io.BytesIO(content))
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        return "\n".join([p for p in pages if p])
    except Exception:
        return ""


def _normalize_source_text(req: DecodeRequest) -> tuple[str, list[str], list[str]]:
    normalized_parts: list[str] = []
    references: list[str] = []
    warnings: list[str] = []

    for i, src in enumerate(req.sources):
        tag = f"{src.title or f'Source {i + 1}'} ({src.kind or 'document'})"
        references.append(tag)
        text = (src.text or "").strip()

        if not text and src.base64Data:
            pdf_text = _extract_pdf_text(src.base64Data)
            if pdf_text:
                text = pdf_text
            else:
                warnings.append(f"Could not extract text from {tag}.")

        if text:
            normalized_parts.append(f"[{tag}]\n{_clean_text(text)}")

    if not normalized_parts:
        normalized_parts.append(_clean_text(req.message))

    return "\n\n".join(normalized_parts), references, warnings


def _split_main_and_provisos(text: str) -> tuple[str, list[str]]:
    text = _clean_text(text)
    markers = list(
        re.finditer(
            r"\b(provided further that|provided that|provided further|subject to|notwithstanding|other than)\b",
            text,
            flags=re.IGNORECASE,
        )
    )
    if not markers:
        return text, []

    main = text[: markers[0].start()].strip()
    provisos: list[str] = []
    for idx, marker in enumerate(markers):
        start = marker.start()
        end = markers[idx + 1].start() if idx + 1 < len(markers) else len(text)
        provisos.append(text[start:end].strip())
    return main, provisos


def _extract_list_items(text: str) -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    for m in _LIST_ITEM_PATTERN.finditer(text):
        items.append({"key": m.group(1).lower(), "text": m.group(2).strip(" ;:\n")})
    return items


def _find_section(text: str) -> str:
    patterns = (
        r"\b(19[0-9]{1,2}[A-Z]{0,2})\b",
        r"\bsection\s+(19[0-9]{1,2}[A-Z]{0,2})\b",
    )
    for pattern in patterns:
        m = re.search(pattern, text, flags=re.IGNORECASE)
        if m:
            return m.group(1).upper()
    return "194J"


def _extract_amount_words(text: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in _AMOUNT_WORD_PATTERN.finditer(text):
        raw = m.group(0)
        phrase = re.sub(r"\s+rupees?\b", "", raw, flags=re.IGNORECASE).strip()
        value = _words_to_number(phrase)
        if value:
            ctx = text[max(0, m.start() - 90): min(len(text), m.end() + 90)]
            out.append(
                {
                    "value": float(value),
                    "raw": raw,
                    "kind": "amount_word",
                    "context": ctx,
                }
            )
    return out


def _extract_number_candidates(text: str) -> dict[str, list[dict[str, Any]]]:
    percents = [
        {"value": float(m.group(1)), "raw": m.group(0)}
        for m in re.finditer(r"\b(\d{1,2}(?:\.\d+)?)\s*(?:%|per cent|percent)\b", text, flags=re.IGNORECASE)
    ]

    digit_amounts: list[dict[str, Any]] = []

    for m in re.finditer(r"\b\d{1,3}(?:,\d{2,3})*(?:\.\d+)?\b", text):
        raw = m.group(0)
        value = float(raw.replace(",", ""))
        ctx = text[max(0, m.start() - 100): min(len(text), m.end() + 100)]
        ctx_l = ctx.lower()

        if re.search(r"section|sub-clause|clause|act|sub-section|subsection|article", ctx_l):
            continue
        if re.search(r"%|per cent|percent", ctx_l):
            continue
        if 1900 <= value <= 2099 and re.search(
            rf"\b(?:{'|'.join(_MONTHS)})\b|day of|before|after|from|with effect|w\.e\.f|year|act",
            ctx_l,
        ):
            continue

        if re.search(
            r"rupee|rupees|rs\.?|amount|aggregate|financial year|credited|paid|payment|distributed|"
            r"does not exceed|exceed|threshold|limit|income|deduction|dividend|commission|rent|interest",
            ctx_l,
        ):
            digit_amounts.append(
                {
                    "value": value,
                    "raw": raw,
                    "kind": "amount_digit",
                    "context": ctx,
                }
            )

    return {
        "percents": percents,
        "amounts": digit_amounts + _extract_amount_words(text),
    }


def _pick_threshold_value(text: str, num_info: dict[str, list[dict[str, Any]]]) -> tuple[float, list[str]]:
    warnings: list[str] = []
    threshold_candidates: list[dict[str, Any]] = []

    for item in num_info["amounts"]:
        ctx_l = item["context"].lower()
        if re.search(
            r"does not exceed|exceed|aggregate|financial year|credited|paid|distributed|"
            r"likely to be credited|likely to be paid|likely to be distributed|no deduction shall be made|"
            r"amount of such|threshold|limit",
            ctx_l,
        ):
            threshold_candidates.append(item)

    if threshold_candidates:
        preferred_words = [x for x in threshold_candidates if x["kind"] == "amount_word"]
        chosen = min(preferred_words, key=lambda x: x["value"]) if preferred_words else min(
            threshold_candidates, key=lambda x: x["value"]
        )
        return float(chosen["value"]), warnings

    safe_amounts = [x for x in num_info["amounts"] if x["value"] >= 1000]
    if safe_amounts:
        chosen = min(safe_amounts, key=lambda x: x["value"])
        return float(chosen["value"]), warnings

    warnings.append("No clear threshold amount found in source.")
    return 0.0, warnings


def _extract_rate(text: str, transaction_type: str) -> tuple[float, list[str]]:
    warnings: list[str] = []
    explicit = [float(m.group(1)) for m in re.finditer(r"\b(\d{1,2}(?:\.\d+)?)\s*(?:%|per cent|percent)\b", text, flags=re.IGNORECASE)]
    if explicit:
        return explicit[0], warnings

    if re.search(r"rates in force", text, flags=re.IGNORECASE):
        warnings.append("Source uses 'rates in force'; rate should be resolved from master data or later confirmation.")
        return 0.0, warnings

    # common statutory fallback mappings for better drafting when rate is directly expressed in words
    lower = text.lower()
    if transaction_type == "Dividend" and re.search(r"ten\s+per\s+cent", lower):
        return 10.0, warnings
    if transaction_type == "Insurance Commission" and re.search(r"ten\s+per\s+cent", lower):
        return 10.0, warnings

    warnings.append("No explicit TDS rate found.")
    return 0.0, warnings


def _infer_transaction(text: str) -> tuple[str, str]:
    t = text.lower()

    if re.search(r"\bdividend\b", t):
        return (
            "Dividend",
            "Transaction decoded as dividend from company-to-shareholder statutory language.",
        )
    if re.search(r"insurance\s+business|policies?\s+of\s+insurance|insurance\s+commission|commission.*insurance", t):
        return (
            "Insurance Commission",
            "Transaction decoded as insurance commission/remuneration for soliciting or procuring insurance business.",
        )
    if re.search(r"professional|technical services|fees for professional", t):
        return (
            "Professional Fees",
            "Transaction decoded as professional or technical service payment.",
        )
    if re.search(r"\brent\b|lease|land|building", t):
        return (
            "Rent - Land/Building",
            "Transaction decoded as rent or lease related payment.",
        )
    if re.search(r"\binterest\b", t):
        return (
            "Interest",
            "Transaction decoded as interest payment.",
        )
    if re.search(r"\bcommission\b", t):
        return (
            "Commission",
            "Transaction decoded as commission because no narrower statutory context was found.",
        )
    return (
        "Payment Covered Under Section",
        "Transaction could not be narrowed confidently; generic covered payment inferred from legal context.",
    )


def _infer_deductor(text: str) -> str:
    t = text.lower()

    if "principal officer of an indian company" in t:
        return "Principal officer of an Indian company"
    if "principal officer" in t and "company" in t:
        return "Principal officer of qualifying company"
    if "any person responsible for paying" in t:
        return "Any person responsible for paying"
    if "person responsible for paying" in t:
        return "Person responsible for paying"
    return "Applicable deductor as per provision"


def _infer_deductee(text: str, transaction_type: str) -> str:
    t = text.lower()

    if "shareholder" in t and "resident in india" in t:
        return "Resident shareholder"
    if "shareholder" in t:
        return "Shareholder"
    if "to a resident" in t:
        return "Resident payee"
    if "to a non-resident" in t or "to non-resident" in t:
        return "Non-resident payee"
    if transaction_type == "Dividend":
        return "Shareholder as per provision"
    return "Applicable payee as per provision"


def _infer_resident_status(text: str) -> str:
    t = text.lower()
    has_resident = bool(re.search(r"resident in india|to a resident|\bresident\b", t))
    has_non_resident = "non-resident" in t or "non resident" in t

    if has_resident and has_non_resident:
        return "both"
    if has_non_resident:
        return "non_resident"
    if has_resident:
        return "resident"
    return "unclear"


def _infer_trigger_event(text: str) -> str:
    t = text.lower()

    if re.search(r"credit.+payment.+whichever is earlier|payment.+credit.+whichever is earlier", t):
        return "earlier_of_payment_or_credit"
    if "whichever is earlier" in t and "credit" in t and "payment" in t:
        return "earlier_of_payment_or_credit"
    if "before making any payment" in t or "before making any distribution" in t:
        return "payment"
    if "credit" in t and "payment" in t:
        return "mixed"
    if "credit" in t:
        return "credit"
    if "payment" in t:
        return "payment"
    if "accrual" in t:
        return "accrual"
    if "booking" in t:
        return "booking"
    return "unclear"


def _infer_threshold_type(text: str) -> str:
    t = text.lower()
    if re.search(
        r"aggregate|cumulative|financial year|likely to be credited|likely to be paid|likely to be distributed|"
        r"aggregate of the amounts|aggregate of amounts",
        t,
    ):
        return "aggregate"
    return "single"


def _infer_amount_basis(text: str) -> str:
    t = text.lower()

    if re.search(r"amount exceeding|excess of|in excess of", t):
        return "excess_only"
    if re.search(r"no deduction shall be made|does not exceed", t):
        return "after_threshold"
    if re.search(r"deduct from the amount of such", t):
        return "full_amount"
    if "first rupee" in t:
        return "from_first_rupee"
    return "full_amount"


def _infer_payment_mode_condition(text: str) -> str | None:
    t = text.lower()
    if "other than cash" in t:
        return "other_than_cash"
    if "cash" in t:
        return "cash"
    return None


def _extract_entity_exclusions(text: str) -> list[tuple[str, str]]:
    exclusions: list[tuple[str, str]] = []
    t = text.lower()

    patterns = [
        (r"life insurance corporation of india", "Life Insurance Corporation of India"),
        (r"general insurance corporation of india", "General Insurance Corporation of India / specified insurance companies"),
        (r"any other insurer", "Any other insurer"),
        (r'"business trust"|business trust', "Business trust"),
        (r"any other person as may be notified", "Notified person"),
    ]

    for pattern, label in patterns:
        if re.search(pattern, t):
            exclusions.append((label, "section_not_applicable"))

    return exclusions


def _detect_historical_proviso(text: str) -> bool:
    return bool(
        re.search(
            rf"\bbefore\b.*(?:{'|'.join(_MONTHS)})\b.*\b(19|20)\d{{2}}\b",
            text,
            flags=re.IGNORECASE,
        )
    )


def _extract_dependencies(text: str) -> list[str]:
    deps: list[str] = []
    patterns = [
        r"section\s+\d+[A-Z]?",
        r"clause\s+\(\d+[A-Z]?\)",
        r"sub-clause\s+\([a-z]\)",
        r"sub-section\s+\(\d+\)",
        r"within the meaning of[^:;\.]*",
        r"as defined in[^:;\.]*",
    ]
    for pattern in patterns:
        for m in re.finditer(pattern, text, flags=re.IGNORECASE):
            deps.append(m.group(0).strip())
    out: list[str] = []
    seen = set()
    for dep in deps:
        key = dep.lower()
        if key not in seen:
            out.append(dep)
            seen.add(key)
    return out[:20]


def _confidence(
    *,
    has_section: bool,
    has_transaction: bool,
    has_threshold: bool,
    has_rate_or_dynamic: bool,
    has_trigger: bool,
    has_resident: bool,
    has_supporting_structure: bool,
) -> float:
    score = 0.40
    if has_section:
        score += 0.10
    if has_transaction:
        score += 0.10
    if has_threshold:
        score += 0.08
    if has_rate_or_dynamic:
        score += 0.08
    if has_trigger:
        score += 0.07
    if has_resident:
        score += 0.05
    if has_supporting_structure:
        score += 0.07
    return round(min(score, 0.95), 2)


def _stable_rule_id(section: str, transaction_type: str, rule_type: str, support_text: str) -> str:
    return f"R-AI-{int(date.today().strftime('%Y%m%d'))}-{abs(hash((section, transaction_type, rule_type, support_text[:120]))) % 100000}"


def _build_rule(
    *,
    section: str,
    transaction_type: str,
    deductor: str,
    deductee: str,
    threshold_value: float,
    threshold_type: str,
    rate: float,
    amount_basis: str,
    trigger_event: str,
    resident_status: str,
    support_text: str,
    source_refs: list[str],
    rule_type: str,
    confidence: float,
    confidence_reason: str,
    effective_date: str | None = None,
    status: str | None = None,
) -> RuleDraftOut:
    final_status = status or ("inactive" if rule_type == "historical_proviso" else "active")

    draft = RuleDraft(
        id=_stable_rule_id(section, transaction_type, rule_type, support_text),
        name=f"{section} {transaction_type} ({rule_type.replace('_', ' ')})",
        section=section,
        transactionType=transaction_type,
        deductor=deductor,
        deductee=deductee,
        thresholdType="aggregate" if threshold_type == "aggregate" else "single",
        thresholdValue=float(threshold_value),
        rate=float(rate),
        effectiveDate=effective_date or date.today().isoformat(),
        priority=2 if rule_type == "base_rule" else 3,
        status=final_status,
        source="ai",
        aiConfidence=confidence,
    )

    return RuleDraftOut(
        ruleDraft=draft,
        ruleTitle=draft.name,
        detailedTransactionNature=f"{transaction_type} decoded from full legal context.",
        ruleType=rule_type,
        residentStatusApplicability=resident_status,
        thresholdInterpretation=(
            "Aggregate/cumulative threshold inferred from financial-year or aggregate wording."
            if threshold_type == "aggregate"
            else "Single threshold inferred from direct statutory wording."
        ),
        amountBasisForDeduction=amount_basis,
        triggerEvent=trigger_event,
        extractedLegalMeaning="Provision was interpreted structurally into charging rule, proviso logic, threshold conditions, and exclusions.",
        supportText=support_text[:1600],
        confidence=confidence,
        confidenceReason=confidence_reason,
        ambiguityPoints=[],
        clarificationPoints=[],
        fieldsNeedingConfirmation=[],
        sourceReferences=source_refs[:8],
        warnings=[],
        legalShape=LegalShape(
            section=section,
            applicability="TDS applicability inferred from statutory payer/payee language.",
            residentStatus=resident_status,
            thresholdBasis="aggregate" if threshold_type == "aggregate" else "single",
            tdsBaseApplication=amount_basis,
            triggerEvent=trigger_event,
            effectivePeriod=effective_date or date.today().isoformat(),
            dependencies=[],
        ),
    )


def _clarification_questions(drafts: list[RuleDraftOut], text: str, rate: float) -> list[str]:
    questions: list[str] = []

    for draft in drafts:
        if draft.ruleDraft.thresholdType == "aggregate":
            questions.append("Should this threshold be treated as aggregate for the full financial year?")
        if draft.ruleType in ("exception", "historical_proviso"):
            questions.append("Should I create a separate exception or inactive rule from this proviso?")
        if draft.residentStatusApplicability == "unclear":
            questions.append("Resident status is not explicit. Should deductee be restricted further?")
        if draft.amountBasisForDeduction == "after_threshold":
            questions.append("Once threshold is crossed, should TDS apply on the full eligible amount under this section?")
        if draft.amountBasisForDeduction == "excess_only":
            questions.append("Please confirm that deduction should apply only on the amount in excess of threshold.")

    if rate == 0.0 and re.search(r"rates in force", text, flags=re.IGNORECASE):
        questions.append("Source says 'rates in force'. Should I resolve the rate from master data instead of fixing it here?")

    out: list[str] = []
    seen = set()
    for q in questions:
        if q not in seen:
            out.append(q)
            seen.add(q)

    return out[:8]


def decode_law_to_rules(req: DecodeRequest) -> DecodeResponse:
    normalized_text, source_refs, ingestion_warnings = _normalize_source_text(req)
    main_text, provisos = _split_main_and_provisos(normalized_text)

    section = _find_section(normalized_text)
    transaction_type, tx_detail = _infer_transaction(normalized_text)
    deductor = _infer_deductor(normalized_text)
    deductee = _infer_deductee(normalized_text, transaction_type)
    resident_status = _infer_resident_status(normalized_text)
    trigger_event = _infer_trigger_event(normalized_text)

    num_info = _extract_number_candidates(normalized_text)
    threshold_value, threshold_warnings = _pick_threshold_value(normalized_text, num_info)
    ingestion_warnings.extend(threshold_warnings)

    rate, rate_warnings = _extract_rate(normalized_text, transaction_type)
    ingestion_warnings.extend(rate_warnings)

    main_threshold_type = _infer_threshold_type(main_text)
    main_amount_basis = _infer_amount_basis(main_text)
    dependencies = _extract_dependencies(normalized_text)

    list_items_main = _extract_list_items(main_text)
    has_supporting_structure = bool(provisos or list_items_main)

    has_section = bool(section)
    has_transaction = bool(transaction_type)
    has_threshold = threshold_value > 0
    has_rate_or_dynamic = rate > 0 or bool(re.search(r"rates in force|ten\s+per\s+cent|five\s+per\s+cent|two\s+per\s+cent", normalized_text, flags=re.IGNORECASE))
    has_trigger = trigger_event != "unclear"
    has_resident = resident_status != "unclear"

    base_confidence = _confidence(
        has_section=has_section,
        has_transaction=has_transaction,
        has_threshold=has_threshold,
        has_rate_or_dynamic=has_rate_or_dynamic,
        has_trigger=has_trigger,
        has_resident=has_resident,
        has_supporting_structure=has_supporting_structure,
    )

    drafts: list[RuleDraftOut] = []

    base_rule = _build_rule(
        section=section,
        transaction_type=transaction_type,
        deductor=deductor,
        deductee=deductee,
        threshold_value=threshold_value if threshold_value > 0 else 0.0,
        threshold_type=main_threshold_type,
        rate=rate,
        amount_basis=main_amount_basis,
        trigger_event=trigger_event,
        resident_status=resident_status,
        support_text=main_text,
        source_refs=source_refs,
        rule_type="base_rule",
        confidence=base_confidence,
        confidence_reason="Main charging provision decoded from payer, payee, trigger, and rate language.",
    )
    base_rule.detailedTransactionNature = tx_detail
    base_rule.legalShape.dependencies = dependencies
    base_rule.extractedLegalMeaning = (
        "Main charging provision decoded as TDS on dividend payment/distribution by company to resident shareholder."
        if transaction_type == "Dividend"
        else "Main charging provision decoded from statutory language."
    )
    drafts.append(base_rule)

    for proviso in provisos:
        proviso_l = proviso.lower()
        proviso_threshold_type = _infer_threshold_type(proviso)
        proviso_amount_basis = _infer_amount_basis(proviso)
        payment_mode_condition = _infer_payment_mode_condition(proviso)
        proviso_items = _extract_list_items(proviso)
        proviso_dependencies = _extract_dependencies(proviso)

        if _detect_historical_proviso(proviso):
            hist_rule = _build_rule(
                section=section,
                transaction_type=transaction_type,
                deductor=deductor,
                deductee=deductee,
                threshold_value=0.0,
                threshold_type="single",
                rate=rate,
                amount_basis=proviso_amount_basis,
                trigger_event=trigger_event,
                resident_status=resident_status,
                support_text=proviso,
                source_refs=source_refs,
                rule_type="historical_proviso",
                confidence=max(base_confidence - 0.08, 0.50),
                confidence_reason="Historical date-based proviso separated from active rule logic.",
                status="inactive",
            )
            hist_rule.detailedTransactionNature = tx_detail
            hist_rule.extractedLegalMeaning = "Historical proviso detected and isolated from active rule creation."
            hist_rule.fieldsNeedingConfirmation.append("Confirm whether this historical proviso should be stored only for reference.")
            hist_rule.legalShape.dependencies = proviso_dependencies
            drafts.append(hist_rule)
            continue

        if re.search(r"no deduction shall be made", proviso_l):
            threshold_rule = _build_rule(
                section=section,
                transaction_type=transaction_type,
                deductor=deductor,
                deductee="Individual shareholder" if "individual" in proviso_l and "shareholder" in proviso_l else deductee,
                threshold_value=threshold_value,
                threshold_type=proviso_threshold_type,
                rate=rate,
                amount_basis="after_threshold",
                trigger_event=trigger_event,
                resident_status=resident_status,
                support_text=proviso,
                source_refs=source_refs,
                rule_type="threshold_exemption",
                confidence=max(base_confidence - 0.02, 0.55),
                confidence_reason="Proviso indicates no deduction up to threshold subject to stated conditions.",
            )
            threshold_rule.detailedTransactionNature = tx_detail
            threshold_rule.extractedLegalMeaning = (
                "Conditional exemption decoded: no deduction where proviso conditions are satisfied up to the threshold."
            )
            threshold_rule.legalShape.dependencies = proviso_dependencies
            if payment_mode_condition == "other_than_cash":
                threshold_rule.clarificationPoints.append("Condition detected: exemption applies only where payment mode is other than cash.")
                threshold_rule.legalShape.exceptions.append("Payment mode must be other than cash.")
            if "individual" in proviso_l:
                threshold_rule.clarificationPoints.append("Condition detected: exemption applies only to individual shareholder.")
                threshold_rule.legalShape.exceptions.append("Applicable only to shareholder being an individual.")
            if proviso_items:
                threshold_rule.clarificationPoints.append(
                    "Multiple proviso conditions detected and treated as combined conditions."
                )
                threshold_rule.legalShape.exceptions.extend([item["text"] for item in proviso_items[:5]])
            threshold_rule.fieldsNeedingConfirmation.append("Confirm whether this threshold exemption should be stored as a separate rule.")
            drafts.append(threshold_rule)
            continue

        exclusions = _extract_entity_exclusions(proviso)
        if exclusions:
            for entity_name, effect in exclusions:
                exclusion_rule = _build_rule(
                    section=section,
                    transaction_type=transaction_type,
                    deductor=deductor,
                    deductee=entity_name,
                    threshold_value=0.0,
                    threshold_type="single",
                    rate=0.0,
                    amount_basis="full_amount",
                    trigger_event=trigger_event,
                    resident_status="unclear",
                    support_text=proviso,
                    source_refs=source_refs,
                    rule_type="exception",
                    confidence=max(base_confidence - 0.04, 0.57),
                    confidence_reason="Entity-specific exclusion detected from proviso wording that section shall not apply.",
                )
                exclusion_rule.detailedTransactionNature = f"{tx_detail} Exclusion detected for {entity_name}."
                exclusion_rule.extractedLegalMeaning = (
                    f"Section {section} exclusion decoded: section not applicable / no TDS for {entity_name} where proviso conditions are satisfied."
                )
                exclusion_rule.clarificationPoints.append(f"Detected exclusion effect: {effect}.")
                exclusion_rule.legalShape.dependencies = proviso_dependencies
                exclusion_rule.legalShape.exceptions.append(f"Section not applicable to {entity_name} where proviso conditions are satisfied.")
                drafts.append(exclusion_rule)
            continue

        generic_exception = _build_rule(
            section=section,
            transaction_type=transaction_type,
            deductor=deductor,
            deductee=deductee,
            threshold_value=threshold_value,
            threshold_type=proviso_threshold_type,
            rate=rate,
            amount_basis=proviso_amount_basis,
            trigger_event=trigger_event,
            resident_status=resident_status,
            support_text=proviso,
            source_refs=source_refs,
            rule_type="exception",
            confidence=max(base_confidence - 0.06, 0.52),
            confidence_reason="Proviso or exception-style language detected and separated into a distinct rule branch.",
        )
        generic_exception.detailedTransactionNature = tx_detail
        generic_exception.extractedLegalMeaning = "Proviso/exception language detected and separated from the main charging rule."
        generic_exception.legalShape.dependencies = proviso_dependencies
        if proviso_items:
            generic_exception.clarificationPoints.append("Structured list conditions detected inside proviso.")
            generic_exception.legalShape.exceptions.extend([item["text"] for item in proviso_items[:5]])
        generic_exception.fieldsNeedingConfirmation.append("Confirm whether this proviso should be stored as a separate exception rule.")
        drafts.append(generic_exception)

    conflicts: list[str] = []
    if any(d.ruleType == "threshold_exemption" for d in drafts) and any(
        d.amountBasisForDeduction == "full_amount" for d in drafts
    ):
        conflicts.append("Potential conflict detected between threshold exemption logic and full-amount deduction interpretation.")

    if rate == 0.0 and re.search(r"rates in force", normalized_text, flags=re.IGNORECASE):
        conflicts.append("Rate is dynamic ('rates in force') and may need master-data resolution before final approval.")

    draft_keys = set()
    deduped_drafts: list[RuleDraftOut] = []
    for d in drafts:
        key = (
            d.ruleType,
            d.ruleDraft.section,
            d.ruleDraft.transactionType,
            d.ruleDraft.deductee,
            d.ruleDraft.thresholdValue,
            d.ruleDraft.rate,
            d.supportText[:200],
        )
        if key not in draft_keys:
            deduped_drafts.append(d)
            draft_keys.add(key)

    drafts = deduped_drafts

    for d in drafts:
        if transaction_type == "Dividend":
            d.detailedTransactionNature = "Dividend payment/distribution context decoded from company-to-shareholder statutory language."

        if d.ruleDraft.thresholdValue == 0.0 and d.ruleType in ("base_rule", "threshold_exemption"):
            d.warnings.append("Threshold could not be decoded reliably; manual review may be required.")

        if d.ruleDraft.rate == 0.0 and d.ruleType == "base_rule":
            d.warnings.append("Rate is unresolved or dynamic; review before approving the rule.")

        if d.residentStatusApplicability == "unclear" and d.ruleType == "base_rule":
            d.ambiguityPoints.append("Resident/non-resident applicability is unclear in source text.")
            d.fieldsNeedingConfirmation.append("Confirm resident status applicability.")

        if d.triggerEvent == "unclear":
            d.ambiguityPoints.append("Trigger event is not explicit from source text.")
            d.fieldsNeedingConfirmation.append("Confirm trigger event.")

        if not d.legalShape.dependencies:
            d.legalShape.dependencies = dependencies

    clarifications = _clarification_questions(drafts, normalized_text, rate)

    assistant_message = (
        "Legal decoding complete. I separated the charging provision from provisos, identified thresholds, "
        "conditions, exclusions, and generated structured rule drafts with explanations."
    )
    summary = (
        f"Read {len(req.sources)} source(s), identified {len(provisos)} proviso/exception block(s), "
        f"and generated {len(drafts)} draft(s) for section {section}."
    )

    return DecodeResponse(
        assistantMessage=assistant_message,
        analysisSummary=summary,
        clarificationQuestions=clarifications,
        ruleDrafts=drafts,
        warnings=ingestion_warnings,
        conflicts=conflicts,
        modelInfo={
            "mode": "python_pipeline",
            "service": "tds-legal-decoder",
            "version": "5.0.0",
            "pipeline": "Read->Split->Classify->Interpret->Generate->Clarify->Return",
        },
        ruleDraft=drafts[0].ruleDraft if drafts else RuleDraft(
            id=_stable_rule_id(section, transaction_type, "base_rule", normalized_text[:120]),
            name=f"{section} {transaction_type} (base rule)",
            section=section,
            transactionType=transaction_type,
            deductor=deductor,
            deductee=deductee,
            thresholdType="single",
            thresholdValue=0.0,
            rate=rate,
            effectiveDate=date.today().isoformat(),
            priority=2,
            status="active",
            source="ai",
            aiConfidence=0.5,
        ),
    )