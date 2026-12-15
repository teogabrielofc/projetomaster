export const buildLegacyJoinRoomResponse = (overrides: Partial<{
  code: number;
  desc: string;
  available: boolean;
  online: boolean;
  deny: boolean;
  full: boolean;
  match: boolean;
}> = {}) => ({
  code: overrides.code ?? 200,
  desc: overrides.desc ?? 'success',
  available: overrides.available ?? true,
  online: overrides.online ?? true,
  deny: overrides.deny ?? false,
  full: overrides.full ?? false,
  match: overrides.match ?? true
});
