import base64
import binascii
import hmac
import io
import json
import os
from pathlib import Path
from typing import List
from fastapi import FastAPI, UploadFile, File, Depends, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import text
from dotenv import load_dotenv
from google import genai
from google.genai import types
import openpyxl
from openpyxl.styles import Font

import models
from database import engine, get_db

load_dotenv()
APP_ENV = os.getenv("APP_ENV", "development").lower()
APP_USERNAME = os.getenv(
    "APP_USERNAME",
    "admin" if APP_ENV != "production" else "",
)
APP_PASSWORD = os.getenv("APP_PASSWORD", "")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

if APP_ENV == "production":
    missing_settings = [
        name
        for name, value in (
            ("APP_USERNAME", APP_USERNAME),
            ("APP_PASSWORD", APP_PASSWORD),
            ("GEMINI_API_KEY", GEMINI_API_KEY),
        )
        if not value
    ]
    if missing_settings:
        raise RuntimeError(
            "Missing required production environment variables: "
            + ", ".join(missing_settings)
        )
    if ":" in APP_USERNAME:
        raise RuntimeError("APP_USERNAME cannot contain a colon.")

if not APP_USERNAME or not APP_PASSWORD:
    raise RuntimeError("APP_USERNAME and APP_PASSWORD must be configured.")

models.Base.metadata.create_all(bind=engine)

with engine.begin() as connection:
    measurement_item_columns = {
        row[1]
        for row in connection.execute(text("PRAGMA table_info(measurement_items)"))
    }
    for column_name in (
        "top_lam",
        "bottom_lam",
        "left_edge",
        "right_edge",
        "top_edge",
        "bottom_edge",
        "grains",
    ):
        if column_name not in measurement_item_columns:
            connection.execute(
                text(
                    f"ALTER TABLE measurement_items "
                    f"ADD COLUMN {column_name} VARCHAR DEFAULT ''"
                )
            )
    added_finished_columns = []
    for column_name in ("finished_width", "finished_height"):
        if column_name not in measurement_item_columns:
            connection.execute(
                text(
                    f"ALTER TABLE measurement_items "
                    f"ADD COLUMN {column_name} FLOAT DEFAULT 0.0"
                )
            )
            added_finished_columns.append(column_name)
    if "finished_height" in added_finished_columns:
        connection.execute(
            text(
                "UPDATE measurement_items "
                "SET finished_height = height"
            )
        )
    if "finished_width" in added_finished_columns:
        connection.execute(
            text(
                "UPDATE measurement_items "
                "SET finished_width = width"
            )
        )

app = FastAPI(title="Handwritten Carpentry Sheet to Excel")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

client = genai.Client(api_key=GEMINI_API_KEY)


def has_valid_basic_auth(authorization: str) -> bool:
    scheme, _, encoded_credentials = authorization.partition(" ")
    if scheme.lower() != "basic" or not encoded_credentials:
        return False

    try:
        credentials = base64.b64decode(
            encoded_credentials,
            validate=True,
        ).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError):
        return False

    username, separator, password = credentials.partition(":")
    return (
        bool(separator)
        and hmac.compare_digest(
            username.encode("utf-8"),
            APP_USERNAME.encode("utf-8"),
        )
        and hmac.compare_digest(
            password.encode("utf-8"),
            APP_PASSWORD.encode("utf-8"),
        )
    )


@app.middleware("http")
async def require_client_auth(request: Request, call_next):
    if (
        request.method == "OPTIONS"
        or request.url.path in {"/health", "/api/auth/login"}
    ):
        return await call_next(request)

    if not has_valid_basic_auth(request.headers.get("authorization", "")):
        return JSONResponse(
            status_code=401,
            content={"detail": "Authentication required."},
        )

    return await call_next(request)


@app.get("/health", include_in_schema=False)
def health_check():
    return {"status": "ok"}


@app.post("/api/auth/login")
def login(request: Request):
    if not has_valid_basic_auth(request.headers.get("authorization", "")):
        raise HTTPException(status_code=401, detail="Invalid username or password.")
    return {"authenticated": True}


MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "50"))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
SUPPORTED_MIME_TYPES = {"application/pdf"}

# --- Pydantic Schemas ---
class ItemSchema(BaseModel):
    room: str = ""
    item_name: str = ""
    grains: str = ""
    qty: int = 1
    width: float = 0.0
    height: float = 0.0
    finished_width: float = 0.0
    finished_height: float = 0.0
    top_lam: str = ""
    bottom_lam: str = ""
    left_edge: str = ""
    right_edge: str = ""
    top_edge: str = ""
    bottom_edge: str = ""
    notes: str = ""

class SheetExtractResponse(BaseModel):
    project_name: str
    items: List[ItemSchema]

class SaveSheetRequest(BaseModel):
    project_name: str
    items: List[ItemSchema]

# --- Endpoints ---
@app.post("/api/extract", response_model=SheetExtractResponse)
async def extract_measurements(file: UploadFile = File(...)):
    content_type = (file.content_type or "").lower()
    if not content_type.startswith("image/") and content_type not in SUPPORTED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail="File must be an image or a PDF.",
        )

    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(image_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds the {MAX_UPLOAD_MB} MB upload limit.",
        )

    prompt = """
    You are an expert interior manufacturing and carpentry estimator.
    Read this handwritten carpenter measurement sheet carefully. If the document
    contains multiple pages, inspect every page in document order.
    Extract every row/line item into structured JSON.
    - Include every measurement row found across all pages.
    - Do not duplicate repeated page headers or repeated room headings.
    - Convert fractions (like 1/2, 3/4) into decimals (0.5, 0.75).
    - Interpret cut dimensions as millimeters unless the sheet clearly shows another unit.
    - Do not extract depth or unit fields.
    - Extract top_lam, bottom_lam, left_edge, right_edge, top_edge, and bottom_edge
      values when written for an item. Use an empty string when not specified.
    - Put any hardware, laminate, or edge-banding remarks into 'notes'.
    """

    try:
        response = client.models.generate_content(
            model="gemini-3.5-flash-lite",
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=file.content_type),
                prompt,
            ],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=SheetExtractResponse,
                temperature=0.1,
            ),
        )
        data = json.loads(response.text)
        for item in data.get("items", []):
            item["finished_height"] = item.get("height", 0.0)
            item["finished_width"] = item.get("width", 0.0)
        return data
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OCR Extraction failed: {str(e)}")


@app.post("/api/save-and-export")
def save_and_export_excel(payload: SaveSheetRequest, db: Session = Depends(get_db)):
    # 1. Save verified data to SQLite
    db_sheet = models.MeasurementSheet(project_name=payload.project_name)
    db.add(db_sheet)
    db.flush()

    for item in payload.items:
        db_item = models.MeasurementItem(
            sheet_id=db_sheet.id,
            room=item.room,
            item_name=item.item_name,
            grains=item.grains,
            qty=item.qty,
            width=item.width,
            height=item.height,
            finished_width=item.finished_width,
            finished_height=item.finished_height,
            top_lam=item.top_lam,
            bottom_lam=item.bottom_lam,
            left_edge=item.left_edge,
            right_edge=item.right_edge,
            top_edge=item.top_edge,
            bottom_edge=item.bottom_edge,
            notes=item.notes,
        )
        db.add(db_item)
    db.commit()

    # 2. Build Excel Workbook
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Carpentry Measurements"

    headers = [
        "CABINET",
        "THICKNESS",
        "S.NO",
        "CUT SIZE(HEIGHT)",
        "CUT SIZE(WIDTH)",
        "QTY",
        "TOP LAM",
        "BOTTOM LAM",
        "LEFT EDGE",
        "RIGHT EDGE",
        "TOP EDGE",
        "BOTTOM EDGE",
        "REMARKS",
        "GRAINS",
        "FINISHED SIZE(HEIGHT)",
        "FINISHED SIZE (WIDTH)",
    ]
    ws.append(headers)

    header_font = Font(bold=True)
    for col_num in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_num)
        cell.font = header_font

    for idx, item in enumerate(payload.items, start=2):
        ws.append([
            item.room,
            item.item_name,
            idx - 1,
            item.height,
            item.width,
            item.qty,
            item.top_lam,
            item.bottom_lam,
            item.left_edge,
            item.right_edge,
            item.top_edge,
            item.bottom_edge,
            item.notes,
            item.grains,
            item.finished_height,
            item.finished_width,
        ])

    # Auto-adjust column widths
    for col in ws.columns:
        max_length = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_length + 4, 30)

    ws.auto_filter.ref = ws.dimensions

    stream = io.BytesIO()
    wb.save(stream)
    stream.seek(0)

    filename = f"{payload.project_name.replace(' ', '_')}_measurements.xlsx"
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if frontend_dist.is_dir():
    app.mount(
        "/",
        StaticFiles(directory=str(frontend_dist), html=True),
        name="frontend",
    )
