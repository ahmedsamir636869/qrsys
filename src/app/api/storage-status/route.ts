import fs from "node:fs/promises";
import path from "node:path";

import { getStorageStatus } from "@/lib/storage";

import { apiError, apiOk } from "../_utils";

export const dynamic = "force-dynamic";

const MIGRATION_FILE_PATH = path.join(
  process.cwd(),
  "supabase",
  "migrations",
  "20261128000001_qr_system_schema.sql",
);

export async function GET() {
  try {
    const status = await getStorageStatus();

    let migrationSql = "";
    try {
      migrationSql = await fs.readFile(MIGRATION_FILE_PATH, "utf8");
    } catch {
      migrationSql = "";
    }

    return apiOk({
      ...status,
      migrationSql,
    });
  } catch (err) {
    console.error("GET /api/storage-status failed:", err);
    return apiError("حدث خطأ أثناء فحص حالة قاعدة البيانات", 500);
  }
}
