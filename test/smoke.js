// Live smoke test — runs against a real ByparrPlus. Requires BYPARR_URL and
// network access to the target sites. Not part of `npm test`.
// Usage: BYPARR_URL=http://127.0.0.1:8191 npm run smoke [PLATE] [DNI]
import { createOsiptelProvider } from "../providers/osiptel.js";
import { createSunarpProvider } from "../providers/sunarp.js";

const plate = process.argv[2] || "CBF268";
const dni = process.argv[3] || "00000000";

const sunarp = createSunarpProvider();
console.log("SUNARP", plate, "…");
const vehicle = await sunarp.query(plate);
console.log(JSON.stringify({ ...vehicle, image: vehicle.image ? vehicle.image.slice(0, 60) + "…" : null }, null, 2));
if (!vehicle.image) throw new Error("smoke: no record image returned");
console.log("SUNARP OK");

const osiptel = createOsiptelProvider();
console.log("OSIPTEL", dni, "…");
const lines = await osiptel.query(dni);
console.log(JSON.stringify({ ...lines, lines: lines.lines.slice(0, 3) }, null, 2));
console.log("OSIPTEL OK");
