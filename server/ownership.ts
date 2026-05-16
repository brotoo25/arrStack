import { chown } from "node:fs/promises";

function configuredOwner(): { uid: number; gid: number } | undefined {
  const uid = Number(process.env.ARRSTACK_UID);
  const gid = Number(process.env.ARRSTACK_GID);

  if (!Number.isInteger(uid) || !Number.isInteger(gid) || uid < 0 || gid < 0) {
    return undefined;
  }

  return { uid, gid };
}

export async function applyGeneratedOwnership(paths: string[]): Promise<void> {
  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    return;
  }

  const owner = configuredOwner();

  if (!owner) {
    return;
  }

  await Promise.all(
    paths.map(async (filePath) => {
      try {
        await chown(filePath, owner.uid, owner.gid);
      } catch {
        // Some Docker Desktop bind mounts do not support chown. The files still exist and remain usable.
      }
    })
  );
}
