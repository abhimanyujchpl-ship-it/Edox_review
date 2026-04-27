# Python AI Service (TDS Legal Decoder)

Run locally:

```bash
cd ai_service
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8001 --reload
```

Health:

`GET http://localhost:8001/health`

Decode API:

`POST http://localhost:8001/v1/tds/decode`
