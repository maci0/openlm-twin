// Dimensions exported by the OpenLM generator (dimensions.json). Millimetres and ohms.
export interface Dimensions {
  travel_mm: number;
  rail_mm: number;
  magnet_length_mm: number;
  bore_mm: number;
  axis_height_mm: number;
  turns: number;
  pitch: number;
  width: number;
  count: number;
  stack: number;
  tube: number;
  support_spacing: number;
  period: number;
  radial: number;
  wire_m: number;
  coil_r: number;
  base: number;
}

/** Check and copy a dimensions.json, so every field is a plain number. */
export function readDimensions(raw: Record<string, number>): Dimensions {
  const number = (key: keyof Dimensions): number => {
    const value = Number(raw[key]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`dimensions.json: ${key} must be a positive number`);
    return value;
  };
  return {
    travel_mm: number("travel_mm"),
    rail_mm: number("rail_mm"),
    magnet_length_mm: number("magnet_length_mm"),
    bore_mm: number("bore_mm"),
    axis_height_mm: number("axis_height_mm"),
    turns: number("turns"),
    pitch: number("pitch"),
    width: number("width"),
    count: number("count"),
    stack: number("stack"),
    tube: number("tube"),
    support_spacing: number("support_spacing"),
    period: number("period"),
    radial: number("radial"),
    wire_m: number("wire_m"),
    coil_r: number("coil_r"),
    base: number("base"),
  };
}

export type ProfileName = "reference" | "compact";

/** Compiled firmware and dimensions for one generated build. */
export interface Profile {
  name: ProfileName;
  dimensions: Dimensions;
  axisFirmware: WebAssembly.Module;
  winderFirmware: WebAssembly.Module;
}

export const WIRE_PITCH_MM = 0.375;
/** Slots 1 to 6 along the shaft: phase index and winding sign. Same as simulation/field.py. */
export const SLOT_PHASE = [2, 1, 0, 2, 1, 0] as const;
export const SLOT_SIGN = [-1, 1, -1, 1, -1, 1] as const;
