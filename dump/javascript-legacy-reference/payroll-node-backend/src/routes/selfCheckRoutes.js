import { Router } from "express";

import { pool } from "../config/db.js";
import {
  duplicateAttendanceMessage,
  findDuplicateAttendanceRecord,
  syncAttendanceRecordColumns
} from "../services/attendanceSummaryService.js";

const UNAUTHORIZED_MESSAGE = "You do not have permission to perform this payroll action.";

const router = Router();

function parsePositiveInteger(raw) {
  const value = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function parseUserId(req) {
  return parsePositiveInteger(req.header("x-payroll-user-id"));
}

function nullableString(value, { upper = false } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function nullableNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getIndiaDateParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    payrollMonth: `${values.year}-${values.month}`
  };
}

function getIndiaTime() {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  }).format(new Date()).replace(/\b(am|pm)\b/i, (match) => match.toUpperCase());
}

function serializeRow(row) {
  if (!row) return null;
  return {
    ...row,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    payload: row.payload || {},
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    deleted_at: row.deleted_at instanceof Date ? row.deleted_at.toISOString() : row.deleted_at
  };
}

function getSelfEmployee(req) {
  const employee = req.payrollAccess?.employee || null;
  const employeeId = parsePositiveInteger(employee?.id);
  const employeeCode = nullableString(employee?.employeeCode, { upper: true });
  const employeeName = nullableString(employee?.employeeName);
  if (!employeeId && !employeeCode && !employeeName) return null;
  return {
    id: employeeId,
    employeeCode,
    employeeName,
    department: nullableString(employee?.department),
    designation: nullableString(employee?.designation)
  };
}

function respondUnauthorized(res) {
  res.status(403).json({ detail: UNAUTHORIZED_MESSAGE });
}

async function findTodaySelfCheckRow(entityId, employee, attendanceDate) {
  const params = [entityId, attendanceDate];
  const identityClauses = [];

  if (employee.id) {
    params.push(employee.id);
    identityClauses.push(`employee_id = $${params.length}`);
  }
  if (employee.employeeCode) {
    params.push(employee.employeeCode);
    identityClauses.push(`upper(coalesce(employee_code, payload->>'employee_code', '')) = upper($${params.length})`);
  }
  if (employee.employeeName) {
    params.push(employee.employeeName);
    identityClauses.push(`lower(coalesce(employee_name, payload->>'employee_name', '')) = lower($${params.length})`);
  }

  if (!identityClauses.length) return null;

  const { rows } = await pool.query(
    `
      SELECT *
      FROM payroll_attendance_records
      WHERE entity_id = $1
        AND operation_date = $2
        AND deleted_at IS NULL
        AND payload->>'source' = 'self_checkin'
        AND (${identityClauses.join(" OR ")})
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `,
    params
  );
  return rows[0] || null;
}

function selfPayload({
  employee,
  attendanceDate,
  payrollMonth,
  time,
  location,
  locationAddress,
  latitude,
  longitude,
  remark,
  status,
  existingPayload = {}
}) {
  const currentStatus = status === "checked_out" ? "Checked Out" : "Checked In";
  return {
    ...existingPayload,
    source: "self_checkin",
    employee_id: employee.id,
    employee_code: employee.employeeCode,
    employee_name: employee.employeeName,
    department: employee.department,
    designation: employee.designation,
    payroll_month: payrollMonth,
    attendance_date: attendanceDate,
    check_date: attendanceDate,
    check_time: time,
    action_type: status === "checked_out" ? "check_out" : "check_in",
    current_status: currentStatus,
    status,
    location_placeholder: location,
    location_address: locationAddress,
    latitude,
    longitude,
    remarks: remark
  };
}

function normalizeSelfRequest(req) {
  const entityId = parsePositiveInteger(req.body?.entity_id ?? req.query?.entity_id);
  const employee = getSelfEmployee(req);
  return {
    entityId,
    employee,
    location: nullableString(req.body?.location),
    locationAddress: nullableString(req.body?.location_address),
    latitude: nullableNumber(req.body?.latitude),
    longitude: nullableNumber(req.body?.longitude),
    remark: nullableString(req.body?.remark)
  };
}

router.post("/checkin/self", async (req, res, next) => {
  try {
    const { entityId, employee, location, locationAddress, latitude, longitude, remark } = normalizeSelfRequest(req);
    if (!entityId || !employee) {
      respondUnauthorized(res);
      return;
    }

    const { date: attendanceDate, payrollMonth } = getIndiaDateParts();
    const existing = await findTodaySelfCheckRow(entityId, employee, attendanceDate);
    if (existing) {
      res.status(422).json({ detail: "Check-in already completed for today." });
      return;
    }

    const time = getIndiaTime();
    const operationKey = `SELF-CHECKIN-${employee.employeeCode || employee.id}-${attendanceDate}`;
    const payload = {
      ...selfPayload({
        employee,
        attendanceDate,
        payrollMonth,
        time,
        location,
        locationAddress,
        latitude,
        longitude,
        remark,
        status: "checked_in"
      }),
      checkin_key: operationKey,
      check_in_time: time,
      check_in_location: location,
      check_in_location_address: locationAddress,
      check_in_latitude: latitude,
      check_in_longitude: longitude,
      check_in_remark: remark
    };
    const duplicate = await findDuplicateAttendanceRecord(entityId, payload);
    if (duplicate) {
      res.status(422).json({ detail: duplicateAttendanceMessage(payload) });
      return;
    }
    const userId = parseUserId(req);

    const { rows } = await pool.query(
      `
        INSERT INTO payroll_attendance_records (
          entity_id,
          employee_id,
          employee_code,
          employee_name,
          operation_key,
          payroll_month,
          operation_date,
          status,
          payload,
          created_by,
          updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'checked_in', $8::jsonb, $9, $10)
        RETURNING *
      `,
      [
        entityId,
        employee.id,
        employee.employeeCode,
        employee.employeeName,
        operationKey,
        payrollMonth,
        attendanceDate,
        JSON.stringify(payload),
        userId,
        userId
      ]
    );
    await syncAttendanceRecordColumns(rows[0].id, entityId, payload, "checked_in", rows[0]);

    res.json({
      success: true,
      data: serializeRow(rows[0]),
      message: "Check-in saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

router.post("/checkout/self", async (req, res, next) => {
  try {
    const { entityId, employee, location, locationAddress, latitude, longitude, remark } = normalizeSelfRequest(req);
    if (!entityId || !employee) {
      respondUnauthorized(res);
      return;
    }

    const { date: attendanceDate, payrollMonth } = getIndiaDateParts();
    const existing = await findTodaySelfCheckRow(entityId, employee, attendanceDate);
    if (!existing) {
      res.status(422).json({ detail: "Please check in first before check out." });
      return;
    }
    if (existing.status === "checked_out" || existing.payload?.check_out_time || existing.payload?.current_status === "Checked Out") {
      res.status(422).json({ detail: "Check-out already completed for today." });
      return;
    }

    const time = getIndiaTime();
    const payload = {
      ...selfPayload({
        employee,
        attendanceDate,
        payrollMonth,
        time,
        location,
        locationAddress,
        latitude,
        longitude,
        remark,
        status: "checked_out",
        existingPayload: existing.payload || {}
      }),
      check_out_time: time,
      check_out_location: location,
      check_out_location_address: locationAddress,
      check_out_latitude: latitude,
      check_out_longitude: longitude,
      check_out_remark: remark
    };

    const { rows } = await pool.query(
      `
        UPDATE payroll_attendance_records
        SET status = 'checked_out',
            payload = $1::jsonb,
            updated_by = $2,
            updated_at = NOW()
        WHERE id = $3
          AND entity_id = $4
          AND deleted_at IS NULL
        RETURNING *
      `,
      [JSON.stringify(payload), parseUserId(req), existing.id, entityId]
    );
    await syncAttendanceRecordColumns(rows[0].id, entityId, payload, "checked_out", rows[0]);

    res.json({
      success: true,
      data: serializeRow(rows[0]),
      message: "Check-out saved successfully."
    });
  } catch (error) {
    next(error);
  }
});

export default router;
