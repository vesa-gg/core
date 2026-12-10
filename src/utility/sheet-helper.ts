export class SheetHelper {
  static STARTING_CELL_OFFSET = 1;

  /** Pulls the row number out of an append's updatedRange, e.g. `Tab!A5:Y5` → 5. */
  static GET_ROW_NUMBER_FROM_UPDATE_RESPONSE(
    updates: { updatedRange?: string | null } | undefined,
  ): number | null {
    const parts = updates?.updatedRange?.split("!");
    if (!parts) {
      return null;
    }
    const cellPart = parts.length > 1 ? parts[1] : null;
    if (!cellPart) {
      return null;
    }
    const match = cellPart.match(/\d+/);
    return match ? Number(match[0]) : null;
  }
}
