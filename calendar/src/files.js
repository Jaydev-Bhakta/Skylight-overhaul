import { open, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

// Writes a new copy and swaps it in, so a power cut never leaves half a file. Only this app's user can read it.
export async function saveFile(name, text) {
  await mkdir(path.dirname(name), { recursive: true });
  const file = await open(`${name}.tmp`, 'w', 0o600);
  try {
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(`${name}.tmp`, name);
}
