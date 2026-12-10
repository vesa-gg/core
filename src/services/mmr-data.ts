import { DB } from "../db/db";

/**
 * ApexAPM MMR data, runtime-neutral: MmrService (Node, with a file cache) and
 * ScrimSeedingService (Workers) both load MMR through these.
 */

/** The ApexAPM export NEWT stores in Nhost Storage. */
export const MMR_FILE_NAME = "apm-mmr.json";

export interface MmrEntry {
  nucleusHash: string;
  weighted_overall_contribution: number;
}

export interface MmrApiResponse {
  status: string;
  data: MmrEntry[];
}

/** Downloads the stored ApexAPM export from Nhost Storage. */
export async function fetchMmrFromNhost(db: DB): Promise<MmrApiResponse> {
  const blob = await db.downloadFileByName(MMR_FILE_NAME);
  return JSON.parse(await blob.text());
}

/** Overstat ID → MMR. Throws if the export isn't the expected shape. */
export function buildMmrMap(json: MmrApiResponse): Map<string, number> {
  if (!Array.isArray(json.data)) {
    throw new Error(`MMR API returned unexpected shape: status=${json.status}`);
  }
  const map = new Map<string, number>();
  for (const entry of json.data) {
    // nucleusHash from apm is currently the overstatId of a Player, this may change in future so keep an eye on it
    map.set(entry.nucleusHash, entry.weighted_overall_contribution);
  }
  return map;
}
