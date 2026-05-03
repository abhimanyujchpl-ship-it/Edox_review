# Reconciliation Test Cases

1. Exact PAN/TAN/section/amount/date should return Matched.
2. Amount within tolerance should return Partial with high confidence.
3. Missing books row should return Missing Books.
4. TDS mismatch should return TDS Gap.
5. High-value mismatch should elevate risk level.
