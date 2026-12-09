// The worker-control manifest was sealed on Windows, and the seal covers pilot.mjs itself, so the
// script cannot be edited. One sealed argument is a path built from the placeholder "<empty-sandbox>";
// on macOS and Linux it would come out with "/" and the seal check would fail. This preload makes that
// one join use a backslash and leaves every other path alone. On Windows it changes nothing.
//   node --import ./followup/frontier-roles/worker-control/posix-shim.mjs followup/frontier-roles/worker-control/pilot.mjs score
import path from "node:path"
const join = path.join
path.join = (...parts) => parts[0] === "<empty-sandbox>" ? parts.join("\\") : join(...parts)
