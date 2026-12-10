import * as fs from "node:fs";
import { DB } from "../db/db";
import { Actor } from "../types/discord-ref";
import { AuthService } from "./auth";
import {
  buildMmrMap,
  fetchMmrFromNhost,
  MmrApiResponse,
  MmrEntry,
} from "./mmr-data";

const CACHE_FILE = "mmr-cache.json";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const API_URL = "https://vesa.apexapm.com/API/stats/all.php";
interface MmrCache {
  fetchedAt: string;
  data: MmrEntry[];
}

export class MmrService {
  constructor(
    private db: DB,
    private authService: AuthService,
  ) {}

  async getMmrMap(
    actor: Actor,
    forceRefresh = false,
  ): Promise<Map<string, number>> {
    await this.authService.requirePermission(actor, "scrim_admin");
    if (!forceRefresh) {
      const cached = this.readCache();
      if (cached) {
        return buildMmrMap({ status: "cached", data: cached.data });
      }
    }
    return this.fetchAndCache();
  }

  private readCache(): MmrCache | null {
    try {
      const raw = fs.readFileSync(CACHE_FILE, "utf-8");
      const cache: MmrCache = JSON.parse(raw);
      const age = Date.now() - new Date(cache.fetchedAt).getTime();
      if (age < CACHE_TTL_MS) {
        return cache;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async fetchAndCache(): Promise<Map<string, number>> {
    const json = process.env.FETCH_MMR_FROM_APM
      ? await this.fetchFromApexapm()
      : await fetchMmrFromNhost(this.db);

    const map = buildMmrMap(json);
    const cache: MmrCache = {
      fetchedAt: new Date().toISOString(),
      data: json.data,
    };
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
    return map;
  }

  private async fetchFromApexapm(): Promise<MmrApiResponse> {
    const response = await fetch(API_URL);
    if (!response.ok) {
      throw new Error(`MMR API responded with status ${response.status}`);
    }
    return response.json() as Promise<MmrApiResponse>;
  }
}
