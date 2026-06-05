from pathlib import Path
import sys
from types import SimpleNamespace


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.Compliance_TDS.backend import tds_module


class _FakeQuery:
    def __init__(self, db: "_FakeDb"):
        self._db = db

    def filter(self, *_args, **_kwargs):
        return self

    def order_by(self, *_args, **_kwargs):
        return self

    def first(self):
        return None

    def delete(self, synchronize_session: bool = False):  # noqa: ARG002
        return self._db.delete_count


class _FakeDb:
    def __init__(self, delete_count: int = 0):
        self.delete_count = delete_count
        self.commits = 0
        self.rollbacks = 0
        self.added: list[object] = []

    def query(self, *_args, **_kwargs):
        return _FakeQuery(self)

    def add(self, row: object) -> None:
        self.added.append(row)

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1


def test_delete_saved_transactions_core_clears_accounted_cache_for_ledger(monkeypatch) -> None:
    cleared: list[int] = []
    monkeypatch.setattr(tds_module, "_clear_accounted_caches", lambda company_id: cleared.append(company_id))
    db = _FakeDb(delete_count=3)

    result = tds_module._delete_saved_transactions_core(
        db=db,
        cid=7,
        ingestion_type="ledger",
        record_keys=["L-1", "L-2"],
    )

    assert result == {"ingestion_type": "ledger", "deleted": 3}
    assert db.commits == 1
    assert cleared == [7]


def test_delete_saved_transactions_core_skips_cache_clear_when_no_keys(monkeypatch) -> None:
    cleared: list[int] = []
    monkeypatch.setattr(tds_module, "_clear_accounted_caches", lambda company_id: cleared.append(company_id))
    db = _FakeDb(delete_count=99)

    result = tds_module._delete_saved_transactions_core(
        db=db,
        cid=9,
        ingestion_type="ledger",
        record_keys=[],
    )

    assert result == {"deleted": 0, "detail": "No record keys provided"}
    assert db.commits == 0
    assert cleared == []


def test_commit_ingestion_rows_clears_accounted_cache_for_ledger(monkeypatch) -> None:
    cleared: list[int] = []
    monkeypatch.setattr(tds_module, "_clear_accounted_caches", lambda company_id: cleared.append(company_id))
    monkeypatch.setattr(tds_module, "_ensure_tds_record_indexes", lambda _db: None)
    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})
    monkeypatch.setattr(tds_module, "_log_upload", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(tds_module, "_log_audit_event", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(
        tds_module,
        "_resolve_ledger_record_key",
        lambda payload, fallback="": (str(payload.get("record_key") or fallback), {}),
    )

    db = _FakeDb()
    req = tds_module.IngestionCommitRequest(
        upload_id="ledger-0001",
        mode="overwrite",
        rows=[
            {
                "record_key": "LEDGER-1",
                "status": "valid",
                "amount": 1250.0,
                "voucher_no": "JV-1",
                "books_ledger_name": "TDS Payable",
            }
        ],
    )

    result = tds_module.commit_ingestion_rows(
        ingestion_type="ledger",
        company_id=7,
        req=req,
        db=db,
        user=SimpleNamespace(id=101),
    )

    assert result.get("detail") == "Ingestion committed"
    assert result.get("inserted") == 1
    assert db.commits == 1
    assert cleared == [7]
