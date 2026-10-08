// Point the app at a throwaway database before any module opens it.
import fs from "fs";
import os from "os";
import path from "path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "personal-os-test-"));
process.env.PERSONAL_OS_DB = path.join(dir, "test.db");
// The throwaway database goes with the test process.
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
