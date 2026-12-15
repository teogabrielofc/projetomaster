export type LegacyOnlineResource = Record<string, unknown>;

/** Response envelope consumed by the APK's TgMapResource model. */
export const buildLegacyOnlineResourcesResponse = (
  resources: LegacyOnlineResource[] = []
) => ({
  code: 200,
  msg: 'success',
  result: {
    ApiOnlineResources: resources
  }
});
