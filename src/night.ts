// The night driver: `node src/night.ts --target targets/documenso.json`.
import { main } from "./crew/night-setup.ts";

process.exitCode = await main(process.argv.slice(2));
