from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field, model_validator


ResidentStatus = Literal["resident", "non_resident", "both", "unclear"]
ThresholdBasis = Literal["single", "aggregate", "cumulative", "mixed", "unclear"]
AmountBasis = Literal["full_amount", "from_first_rupee", "after_threshold", "excess_only", "unclear"]
TriggerEvent = Literal[
    "payment",
    "credit",
    "earlier_of_payment_or_credit",
    "before_payment_or_distribution",
    "accrual",
    "booking",
    "mixed",
    "unclear",
]
RuleType = Literal[
    "base_rule",
    "threshold_exemption",
    "exception",
    "override",
    "historical_proviso",
    "alternate_rate",
    "special_applicability",
]


class SourceIn(BaseModel):
    title: str | None = None
    kind: str | None = None
    text: str | None = None
    fileName: str | None = None
    mimeType: str | None = None
    base64Data: str | None = None

    @model_validator(mode="after")
    def _has_content(self) -> "SourceIn":
        if (self.text and self.text.strip()) or (self.base64Data and self.base64Data.strip()):
            return self
        raise ValueError("Each source must contain text or base64Data")


class ChatHistoryIn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=5000)


class DecodeRequest(BaseModel):
    message: str = Field(min_length=1, max_length=6000)
    sources: list[SourceIn] = Field(default_factory=list, max_length=40)
    chatHistory: list[ChatHistoryIn] = Field(default_factory=list, max_length=50)


class RuleDraft(BaseModel):
    id: str
    name: str
    section: str
    transactionType: str
    deductor: str
    deductee: str
    thresholdType: Literal["single", "aggregate"]
    thresholdValue: float
    rate: float
    effectiveDate: str
    priority: int
    status: Literal["active", "inactive"]
    source: Literal["ai"] = "ai"
    aiConfidence: float


class LegalShape(BaseModel):
    section: str | None = None
    subsection: str | None = None
    clause: str | None = None
    proviso: str | None = None
    explanation: str | None = None
    applicability: str | None = None
    residentStatus: ResidentStatus = "unclear"
    thresholdBasis: ThresholdBasis = "unclear"
    tdsBaseApplication: AmountBasis = "unclear"
    triggerEvent: TriggerEvent = "unclear"
    effectivePeriod: str | None = None
    exceptions: list[str] = Field(default_factory=list)
    overrides: list[str] = Field(default_factory=list)
    dependencies: list[str] = Field(default_factory=list)


class RuleDraftOut(BaseModel):
    ruleDraft: RuleDraft
    ruleTitle: str | None = None
    detailedTransactionNature: str | None = None
    ruleType: RuleType = "base_rule"
    residentStatusApplicability: ResidentStatus = "unclear"
    thresholdInterpretation: str | None = None
    amountBasisForDeduction: AmountBasis = "unclear"
    triggerEvent: TriggerEvent = "unclear"
    extractedLegalMeaning: str
    supportText: str
    confidence: float
    confidenceReason: str
    ambiguityPoints: list[str] = Field(default_factory=list)
    clarificationPoints: list[str] = Field(default_factory=list)
    fieldsNeedingConfirmation: list[str] = Field(default_factory=list)
    sourceReferences: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    legalShape: LegalShape


class DecodeResponse(BaseModel):
    assistantMessage: str
    analysisSummary: str
    clarificationQuestions: list[str] = Field(default_factory=list)
    ruleDrafts: list[RuleDraftOut]
    warnings: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    modelInfo: dict
    ruleDraft: RuleDraft