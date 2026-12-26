from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
from database import Base

class MeasurementSheet(Base):
    __tablename__ = "measurement_sheets"

    id = Column(Integer, primary_key=True, index=True)
    project_name = Column(String, default="Untitled Sheet")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    items = relationship("MeasurementItem", back_populates="sheet", cascade="all, delete-orphan")

class MeasurementItem(Base):
    __tablename__ = "measurement_items"

    id = Column(Integer, primary_key=True, index=True)
    sheet_id = Column(Integer, ForeignKey("measurement_sheets.id"))
    room = Column(String, default="")
    item_name = Column(String, default="")
    grains = Column(String, default="")
    qty = Column(Integer, default=1)
    width = Column(Float, default=0.0)
    height = Column(Float, default=0.0)
    finished_width = Column(Float, default=0.0)
    finished_height = Column(Float, default=0.0)
    top_lam = Column(String, default="")
    bottom_lam = Column(String, default="")
    left_edge = Column(String, default="")
    right_edge = Column(String, default="")
    top_edge = Column(String, default="")
    bottom_edge = Column(String, default="")
    notes = Column(String, default="")

    sheet = relationship("MeasurementSheet", back_populates="items")
