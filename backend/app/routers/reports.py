import json
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session
from sqlalchemy import and_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from typing import Optional
from datetime import date, datetime, time, timedelta

from ..database import get_db
from ..models.user import User
from ..services.auth_service import get_current_user, require_role, ensure_site_access, get_user_site_ids, should_mask_plates, mask_plate
from ..services.report_service import get_vehicle_analytics, export_events_csv
from ..services.audit_service import log_audit_event
from ..models import Site, Camera, ParkingTicket, Alert, AuditLog, AIConfiguration, ReportFormat

router = APIRouter(prefix="/reports", tags=["Analytics & Reports"])

# Explicitly curated report fields keep credentials, password hashes, and raw AI geometry out of reports.
CUSTOM_REPORTS = {
    "sites": (Site, "Parking Sites", ["code", "name", "address", "city", "status", "total_capacity", "current_occupancy", "operating_hours", "created_at"]),
    "cameras": (Camera, "Cameras", ["code", "name", "site_id", "location", "camera_type", "source_type", "stream_status", "ai_processing", "fps", "latency_ms", "resolution", "expected_fps", "reconnect_attempts", "is_active", "created_at"]),
    "parking_tickets": (ParkingTicket, "Parking Tickets", ["ticket_number", "site_id", "vehicle_registration", "vehicle_type", "entry_time", "exit_time", "duration_minutes", "amount", "payment_status", "ticket_status", "ai_match_status", "match_confidence", "discrepancy_type", "external_pms_ref", "created_at"]),
    "alerts": (Alert, "Alerts", ["alert_type", "site_id", "site_name", "camera_id", "camera_name", "severity", "message", "status", "assigned_to_name", "created_at", "acknowledged_at", "resolved_at"]),
    "audit_logs": (AuditLog, "Audit Logs", ["actor_name", "actor_role", "action", "resource_type", "resource_id", "outcome", "timestamp"]),
    "ai_configurations": (AIConfiguration, "AI Configurations", ["camera_id", "version", "name", "status", "is_active", "creator_name", "change_reason", "model_name", "confidence_threshold", "iou_threshold", "tracking_max_age", "deduplication_seconds", "enabled_classes", "created_at", "published_at"]),
}

def _site_scope_expression(model):
    """Column that ties rows of a report model to a site, or None when it has no direct site link."""
    if model is Site:
        return model.id
    if "site_id" in model.__table__.columns:
        return model.site_id
    return None


# Must match the roles allowed on GET /audit-logs.
AUDIT_LOG_ROLES = {"Super Admin", "Administrator", "Auditor"}

# Roles allowed to use the report builder at all (mirrors the require_role lists below).
REPORT_BUILDER_ROLES = ["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]

# Per-table role gate for reports. Tables not listed are open to every REPORT_BUILDER_ROLES role
# (site-scoped roles still see only their assigned sites' rows, enforced in run_custom_report).
# The schema and query endpoints both read this map, so the UI never offers a table that would
# then be refused on Generate (A.8.3 / least privilege, applied consistently).
REPORT_TABLE_ROLES = {
    "audit_logs": AUDIT_LOG_ROLES,
}


def allowed_report_tables(user: User) -> set:
    """Report tables this user's role may query (and therefore see in the builder)."""
    return {
        key for key in CUSTOM_REPORTS
        if key not in REPORT_TABLE_ROLES or user.role in REPORT_TABLE_ROLES[key]
    }

# A.8.11: personal-data columns masked for roles where should_mask_plates() is true.
PLATE_FIELDS = {"vehicle_registration", "license_plate"}

DATE_FIELDS = {"created_at", "updated_at", "entry_time", "exit_time", "timestamp", "acknowledged_at", "resolved_at", "published_at"}


CAMERA_FIELDS = ["code", "name", "site_id", "location", "camera_type", "source_type", "stream_status", "ai_processing", "fps", "latency_ms", "resolution", "expected_fps", "reconnect_attempts", "is_active", "created_at"]
SITE_FIELDS = ["code", "name", "address", "city", "status", "total_capacity", "current_occupancy", "operating_hours", "created_at"]
CUSTOM_RELATIONS = {
    "parking_tickets": {
        "site": {"label": "Parking Site", "description": "Match each ticket's site ID to the site record.", "model": Site, "base_field": "site_id", "related_field": "id", "fields": SITE_FIELDS},
        "entry_camera": {"label": "Entry Camera", "description": "Match the ticket's entry camera ID to the camera record.", "model": Camera, "base_field": "entry_camera_id", "related_field": "id", "fields": CAMERA_FIELDS},
        "exit_camera": {"label": "Exit Camera", "description": "Match the ticket's exit camera ID to the camera record.", "model": Camera, "base_field": "exit_camera_id", "related_field": "id", "fields": CAMERA_FIELDS},
    },
    "cameras": {
        "site": {"label": "Parking Site", "description": "Match each camera's site ID to the site record.", "model": Site, "base_field": "site_id", "related_field": "id", "fields": SITE_FIELDS},
    },
    "alerts": {
        "site": {"label": "Parking Site", "description": "Match the alert's site ID to the site record.", "model": Site, "base_field": "site_id", "related_field": "id", "fields": SITE_FIELDS},
        "camera": {"label": "Camera", "description": "Match the alert's camera ID to the camera record.", "model": Camera, "base_field": "camera_id", "related_field": "id", "fields": CAMERA_FIELDS},
    },
    "ai_configurations": {
        "camera": {"label": "Camera", "description": "Match the AI configuration's camera ID to the camera record.", "model": Camera, "base_field": "camera_id", "related_field": "id", "fields": CAMERA_FIELDS},
    },
}


def _column_catalog(source_key, source_label, model, fields):
    result = []
    for field in fields:
        column = model.__table__.columns[field]
        result.append({
            "key": f"{source_key}.{field}",
            "source": source_key,
            "label": f"{source_label} - {field.replace('_', ' ').title()}",
            "type": str(column.type).lower(),
            "recommended": field in {"ticket_number", "name", "event_code", "message", "timestamp", "entry_time", "status", "site_id"},
        })
    return result


def _columns_for(table_key, related_key=""):
    model, label, fields = CUSTOM_REPORTS[table_key]
    columns = _column_catalog("base", label, model, fields)
    relation = None
    related_model = None
    if related_key:
        relation = CUSTOM_RELATIONS.get(table_key, {}).get(related_key)
        if relation is None:
            raise HTTPException(status_code=400, detail="That table relationship is not supported")
        related_model = aliased(relation["model"], name=related_key)
        columns.extend(_column_catalog(related_key, relation["label"], relation["model"], relation["fields"]))
    return model, label, fields, relation, related_model, columns


def _resolve_column(column_key, columns, table_key, relation):
    item = next((column for column in columns if column["key"] == column_key), None)
    if not item:
        raise HTTPException(status_code=400, detail="One or more selected report details are invalid")
    source, field = column_key.split(".", 1)
    if source == "base":
        model = CUSTOM_REPORTS[table_key][0]
    elif relation and source == next((key for key, value in CUSTOM_RELATIONS.get(table_key, {}).items() if value is relation), None):
        model = relation["model"]
    else:
        raise HTTPException(status_code=400, detail="One or more selected report details are invalid")
    return source, field, model


def _custom_report_schema(allowed_tables=None):
    tables = []
    for key, (model, label, fields) in CUSTOM_REPORTS.items():
        if allowed_tables is not None and key not in allowed_tables:
            continue
        relations = []
        for relation_key, relation in CUSTOM_RELATIONS.get(key, {}).items():
            relations.append({
                "key": relation_key,
                "label": relation["label"],
                "description": relation["description"],
                "columns": _column_catalog(relation_key, relation["label"], relation["model"], relation["fields"]),
                "date_fields": [f"{relation_key}.{field}" for field in relation["fields"] if field in DATE_FIELDS],
                "has_site_filter": relation["model"] is Site or "site_id" in relation["fields"],
            })
        tables.append({
            "key": key,
            "label": label,
            "columns": _column_catalog("base", label, model, fields),
            "date_fields": [f"base.{field}" for field in fields if field in DATE_FIELDS],
            "relations": relations,
            "has_site_filter": "site_id" in fields or key == "sites",
        })
    return tables


@router.get("/custom/schema")
def get_custom_report_schema(
    current_user: User = Depends(require_role(REPORT_BUILDER_ROLES))
):
    # The catalog is the list of tables the signed-in role may actually report on, so the
    # builder only ever offers sources that Generate will accept (A.8.3). The field lists
    # themselves stay allowlisted (no credentials, hashes, or raw AI geometry).
    return _custom_report_schema(allowed_report_tables(current_user))


@router.get("/custom/saved")
def list_saved_report_formats(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]))
):
    formats = db.query(ReportFormat).filter(ReportFormat.user_id == current_user.id).order_by(ReportFormat.created_at.desc()).all()
    return [{"id": item.id, "name": item.name, "config": json.loads(item.config_json), "created_at": item.created_at.isoformat()} for item in formats]


@router.post("/custom/saved")
def save_report_format(
    payload: dict = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]))
):
    name = str(payload.get("name", "")).strip()
    config = payload.get("config")
    if not name or len(name) > 100 or not isinstance(config, dict):
        raise HTTPException(status_code=400, detail="Enter a name up to 100 characters and a report format")
    table_key = config.get("table")
    if table_key not in CUSTOM_REPORTS:
        raise HTTPException(status_code=400, detail="Choose a supported report table")
    related_key = config.get("related_table") or ""
    _, _, _, relation, _, columns = _columns_for(table_key, related_key)
    selected = config.get("columns")
    if not isinstance(selected, list) or not selected or any(not isinstance(key, str) for key in selected) or len(set(selected)) != len(selected):
        raise HTTPException(status_code=400, detail="Select at least one report detail before saving")
    for column_key in selected:
        _resolve_column(column_key, columns, table_key, relation)
    raw_limit = config.get("limit", 500)
    if raw_limit == "all":
        limit = "all"
    else:
        try:
            limit = max(1, min(int(raw_limit), 1000))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Choose a valid maximum row count")
    config["limit"] = limit
    template = db.query(ReportFormat).filter(
        ReportFormat.user_id == current_user.id,
        ReportFormat.name == name
    ).first()
    updated = template is not None
    if template:
        template.config_json = json.dumps(config)
    else:
        template = ReportFormat(user_id=current_user.id, name=name, config_json=json.dumps(config))
        db.add(template)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="This report format could not be saved. Please try again.") from exc
    db.refresh(template)
    log_audit_event(db, "CUSTOM_REPORT_FORMAT_UPDATE" if updated else "CUSTOM_REPORT_FORMAT_SAVE", "ReportFormat", template.id, current_user, {"name": name, "table": table_key, "related_table": related_key})
    return {"id": template.id, "name": template.name, "config": config, "created_at": template.created_at.isoformat()}


@router.delete("/custom/saved/{format_id}")
def delete_saved_report_format(
    format_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]))
):
    template = db.query(ReportFormat).filter(ReportFormat.id == format_id, ReportFormat.user_id == current_user.id).first()
    if not template:
        raise HTTPException(status_code=404, detail="Saved report format not found")
    db.delete(template)
    db.commit()
    log_audit_event(db, "CUSTOM_REPORT_FORMAT_DELETE", "ReportFormat", format_id, current_user, {"name": template.name})
    return {"message": "Saved report format deleted"}


@router.post("/custom/query")
def run_custom_report(
    payload: dict = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["Super Admin", "Administrator", "Site Manager", "Analyst", "Auditor", "Monitoring Operator"]))
):
    table_key = payload.get("table")
    if table_key not in CUSTOM_REPORTS:
        raise HTTPException(status_code=400, detail="Choose a supported report table")
    related_key = payload.get("related_table") or ""
    allowed = allowed_report_tables(current_user)
    for requested in (table_key, related_key):
        if requested and requested in CUSTOM_REPORTS and requested not in allowed:
            raise HTTPException(status_code=403, detail="Your role cannot report on this table")
    model, label, allowed_fields, relation, related_model, columns = _columns_for(table_key, related_key)
    fields = payload.get("columns")
    if not isinstance(fields, list) or not fields or len(fields) > len(columns) or any(not isinstance(key, str) for key in fields):
        raise HTTPException(status_code=400, detail="Select at least one valid column")
    if len(set(fields)) != len(fields):
        raise HTTPException(status_code=400, detail="One or more selected columns are invalid")
    resolved = [_resolve_column(field, columns, table_key, relation) for field in fields]
    expressions = []
    for source, field, source_model in resolved:
        expression_model = related_model if source != "base" else model
        expressions.append(getattr(expression_model, field))
    query = db.query(*expressions).select_from(model)
    # A.8.3: site-scoped users only report on rows (and joined rows) of their assigned sites.
    scope = get_user_site_ids(current_user)
    scope_values = None if scope is None else (list(scope) or [-1])
    if relation:
        join_source = related_model
        join_condition = getattr(model, relation["base_field"]) == getattr(join_source, relation["related_field"])
        if scope_values is not None:
            related_scope = related_model.id if relation["model"] is Site else getattr(related_model, "site_id", None)
            if related_scope is not None:
                join_condition = and_(join_condition, related_scope.in_(scope_values))
        query = query.outerjoin(join_source, join_condition)
    if scope_values is not None:
        base_scope = _site_scope_expression(model)
        if base_scope is not None:
            query = query.filter(base_scope.in_(scope_values))
        elif model is AIConfiguration:
            query = query.filter(model.camera_id.in_(db.query(Camera.id).filter(Camera.site_id.in_(scope_values))))
        else:
            raise HTTPException(status_code=403, detail="Your role cannot report on this table")

    site_id = payload.get("site_id")
    if site_id is not None:
        if "site_id" in allowed_fields:
            site_expression = model.site_id
        elif table_key == "sites":
            site_expression = model.id
        elif relation and relation["model"] is Site:
            site_expression = related_model.id
        elif relation and relation["model"] is Camera and "site_id" in relation["fields"]:
            site_expression = related_model.site_id
        else:
            raise HTTPException(status_code=400, detail="Site filtering is not available for this table")
        try:
            site_id = int(site_id)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Site must be a valid site ID")
        ensure_site_access(current_user, site_id)
        query = query.filter(site_expression == site_id)

    date_field = payload.get("date_field")
    start_date = payload.get("start_date")
    end_date = payload.get("end_date")
    if date_field or start_date or end_date:
        if not isinstance(date_field, str):
            raise HTTPException(status_code=400, detail="Choose a valid date column")
        date_column = next((column for column in columns if column["key"] == date_field), None)
        if not date_column or date_field.rsplit(".", 1)[1] not in DATE_FIELDS:
            raise HTTPException(status_code=400, detail="Choose a valid date column")
        if not start_date or not end_date:
            raise HTTPException(status_code=400, detail="Choose both start and end dates")
        try:
            start = date.fromisoformat(start_date)
            end = date.fromisoformat(end_date)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Dates must use YYYY-MM-DD format")
        if start > end:
            raise HTTPException(status_code=400, detail="Start date must be on or before end date")
        # Database timestamps are stored in UTC; date controls use the Karachi local day.
        start_utc = datetime.combine(start, time.min) - timedelta(hours=5)
        end_utc = datetime.combine(end + timedelta(days=1), time.min) - timedelta(hours=5)
        date_source, date_name, _ = _resolve_column(date_field, columns, table_key, relation)
        date_expression = getattr(related_model if date_source != "base" else model, date_name)
        query = query.filter(and_(date_expression >= start_utc, date_expression < end_utc))

    raw_limit = payload.get("limit", 500)
    if raw_limit == "all":
        limit = None
    else:
        try:
            limit = max(1, min(int(raw_limit), 1000))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Choose a valid maximum row count")
    if hasattr(model, "id"):
        query = query.order_by(model.id.desc())
    if limit is None:
        rows = query.all()
        truncated = False
    else:
        rows = query.limit(limit + 1).all()
        truncated = len(rows) > limit
        rows = rows[:limit]
    masked_keys = {key for key, (_, name, _) in zip(fields, resolved) if name in PLATE_FIELDS} if should_mask_plates(current_user) else set()
    data = [
        {
            field: mask_plate(value) if field in masked_keys else (value.isoformat() if hasattr(value, "isoformat") else value)
            for field, value in zip(fields, row)
        }
        for row in rows
    ]

    report_label = f"{label} + {relation['label']}" if relation else label
    log_audit_event(db, "CUSTOM_REPORT_GENERATE", report_label, actor=current_user, details={"table": table_key, "related_table": related_key, "columns": fields, "row_count": len(data), "site_id": site_id})
    return {"table": table_key, "related_table": related_key, "label": report_label, "columns": fields, "rows": data, "row_count": len(data), "limit": limit, "truncated": truncated}

@router.get("/vehicles")
def get_vehicle_reports(
    site_id: Optional[int] = Query(None),
    days: int = Query(7, ge=1, le=366),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if (start_date is None) != (end_date is None):
        raise HTTPException(status_code=400, detail="Provide both start_date and end_date")
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=400, detail="start_date must be on or before end_date")
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    return get_vehicle_analytics(db, site_id, days, start_date, end_date, site_ids=get_user_site_ids(current_user))

@router.get("/export")
def export_reports(
    site_id: Optional[int] = Query(None),
    format: str = Query("csv"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if (start_date is None) != (end_date is None):
        raise HTTPException(status_code=400, detail="Provide both start_date and end_date")
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=400, detail="start_date must be on or before end_date")
    if site_id is not None:
        ensure_site_access(current_user, site_id)
    csv_data = export_events_csv(
        db, site_id, start_date, end_date,
        site_ids=get_user_site_ids(current_user),
        mask_plates=should_mask_plates(current_user),
    )
    
    log_audit_event(
        db=db,
        action="REPORT_EXPORT",
        resource_type="VehicleEvent",
        actor=current_user,
        details={"format": format, "site_id": site_id, "start_date": str(start_date) if start_date else None, "end_date": str(end_date) if end_date else None}
    )

    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=vehicle_events_report_{site_id or 'all'}.csv"}
    )
