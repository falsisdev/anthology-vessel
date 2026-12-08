declare module "vessel" {
  export type PluginCapability =
    | "vod"
    | "search"
    | "live_tv"
    | "subtitles"
    | "extractor"
    | "stream"
    | "debrid";
  export type ContentCategory = "movie" | "series" | "anime" | "live";
  export type MediaType = "movie" | "series" | "live";
  export type ContentRating = "sfw" | "nsfw";
  export type EpisodeTag = "sub" | "dub" | "raw";
  export type RelationKind = "sequel" | "prequel" | "side_story" | "spin_off" | "related";
  export type HomeSectionLayout = "poster" | "landscape";

  export type StreamKind =
    | "hls"
    | "dash"
    | "mpeg_ts"
    | "mp4"
    | "mkv"
    | "webm"
    | "auto"
    | "embed"
    | "torrent";

  export type AudioType = "sub" | "dub" | "original";

  export type StreamFlag =
    | "subtitled"
    | "dubbed"
    | "multi_audio"
    | "hdr"
    | "direct"
    | "requires_proxy";

  export type SubtitleFormat = "srt" | "ass" | "ssa" | "vtt";

  export type SkipSegmentType = "intro" | "recap" | "credits" | "preview";

  export type SettingFieldType = "text" | "secret" | "toggle" | "select";

  export interface SettingSelectOption {
    label: string;
    value: string;
  }

  export interface PluginSettingField {
    key: string;
    label: string;
    type: SettingFieldType;
    default?: boolean | string;
    required?: boolean;
    placeholder?: string;
    options?: SettingSelectOption[];
  }

  export type PluginUiModuleSurface =
    | "navbar_page"
    | "navbar_popover"
    | "home_widget"
    | "details_widget"
    | "live_tv_widget";

  export interface PluginWidgetPermissions {
    resizable?: boolean;
    allowStyleOverride?: boolean;
    removable?: boolean;
  }

  export interface PluginUiModuleDecl {
    id: string;
    title: string;
    description?: string;
    surface: PluginUiModuleSurface;
    icon?: string;
    defaultCols?: number;
    minCols?: number;
    maxCols?: number;
    defaultHeight?: string;
    permissions?: PluginWidgetPermissions;
    refreshIntervalSecs?: number;
  }

  export type UiDslAction =
    | { kind: "open_details"; native_id: string }
    | { kind: "play_stream"; stream_id: string; title?: string }
    | { kind: "open_search"; query: string; filters?: Record<string, string> }
    | { kind: "navigate_module"; module_id: string }
    | { kind: "run_plugin_action"; action_id: string; payload?: Record<string, unknown> }
    | { kind: "refresh_module" }
    | { kind: "show_toast"; message: string };

  export interface UiDslTab {
    id: string;
    label: string;
    content: UiDslNode;
  }

  export interface UiDslSelectOption {
    label: string;
    value: string;
  }

  export interface UiDslMediaItem {
    nativeId: string;
    title: string;
    subtitle?: string;
    poster?: string;
    badge?: string;
    action?: UiDslAction;
  }

  export interface UiDslTimelineEntry {
    timeLabel: string;
    title: string;
    subtitle?: string;
    live?: boolean;
    action?: UiDslAction;
  }

  export interface UiDslKeyValue {
    key: string;
    value: string;
  }

  export type UiDslNode =
    | { type: "row"; gap?: number; wrap?: boolean; children: UiDslNode[] }
    | { type: "column"; gap?: number; children: UiDslNode[] }
    | { type: "grid"; cols?: number; gap?: number; children: UiDslNode[] }
    | { type: "card"; title?: string; subtitle?: string; accent?: string; child: UiDslNode }
    | { type: "tabs"; active_id?: string; tabs: UiDslTab[] }
    | { type: "accordion"; title: string; expanded?: boolean; child: UiDslNode }
    | { type: "media_card_row"; title?: string; items: UiDslMediaItem[] }
    | { type: "timeline"; entries: UiDslTimelineEntry[] }
    | { type: "calendar_grid"; heading?: string; days: UiDslTimelineEntry[] }
    | { type: "stat_tile"; label: string; value: string; delta?: string; tone?: string }
    | { type: "progress_bar"; label?: string; percent: number; value_label?: string }
    | { type: "key_value_table"; rows: UiDslKeyValue[] }
    | { type: "badge"; text: string; tone?: string }
    | { type: "live_dot"; label: string }
    | { type: "markdown_text"; content: string }
    | { type: "button"; label: string; icon?: string; variant?: string; action: UiDslAction }
    | { type: "search_box"; placeholder: string; value?: string; action_id: string }
    | { type: "filter_chips"; options: UiDslSelectOption[]; selected?: string; action_id: string };

  export interface UiDslDocument {
    schemaVersion: 1;
    title?: string;
    badge?: string;
    refreshSecs?: number;
    root: UiDslNode;
  }

  export interface UiModuleRenderContext {
    moduleId?: string;
    surface?: PluginUiModuleSurface;
    media?: {
      nativeId?: string;
      type?: MediaType;
      title?: string;
      externalIds?: ExternalIds;
    };
    channelId?: string;
  }

  export interface PluginManifest {
    schemaVersion: 1;
    id: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    entry: string;
    icon?: string;
    minCoreVersion?: string;
    capabilities: PluginCapability[];
    contentTypes?: ContentCategory[];
    languages?: string[];
    domains?: string[];
    allowAnyHttps?: boolean;
    isAdult?: boolean;
    files?: string[];
    settingsSchema?: PluginSettingField[];
    uiModules?: PluginUiModuleDecl[];
    configureUrl?: string;
  }

  export interface RepoPluginEntry {
    id: string;
    name: string;
    version: string;
    description?: string;
    capabilities: PluginCapability[];
    contentTypes?: ContentCategory[];
    languages?: string[];
    isAdult?: boolean;
    iconUrl?: string;
    downloadUrl?: string;
    sourcePath?: string;
    sha256?: string;
    minCoreVersion?: string;
  }

  export interface RepoIndex {
    schemaVersion: 1;
    id: string;
    name: string;
    description?: string;
    author?: string;
    website?: string;
    iconUrl?: string;
    pluginLists: string[];
    sharedExtractors?: {
      id: string;
      version: string;
      downloadUrl: string;
      sha256?: string;
    };
    plugins: RepoPluginEntry[];
  }

  export interface ExternalIds {
    tmdb?: number;
    imdb?: string;
    tvdb?: number;
    anilist?: number;
    kitsu?: number;
    mal?: number;
    simkl?: number;
  }

  export interface MediaSummary {
    nativeId: string;
    pluginId?: string;
    type: MediaType;
    isAnime?: boolean;
    title: string;
    year?: number;
    poster?: string;
    rating?: number;
  }

  export interface SeasonSummary {
    id: string;
    season: number;
    title?: string;
    episodeCount?: number;
    poster?: string;
  }

  export interface MediaRelation {
    kind: RelationKind;
    nativeId: string;
    title: string;
    type: MediaType;
    isAnime?: boolean;
    poster?: string;
  }

  export interface Episode {
    streamId: string;
    season: number;
    episode: number;
    absoluteEpisode?: number;
    title?: string;
    overview?: string;
    thumbnail?: string;
    airDate?: string;
    tags?: EpisodeTag[];
  }

  export interface MediaDetail {
    nativeId: string;
    pluginId?: string;
    type: MediaType;
    isAnime?: boolean;
    title: string;
    originalTitle?: string;
    year?: number;
    synopsis?: string;
    poster?: string;
    backdrop?: string;
    trailerUrl?: string;
    genres?: string[];
    rating?: number;
    status?: string;
    contentRating?: ContentRating;
    externalIds?: ExternalIds;
    seasons?: SeasonSummary[];
    episodes: Episode[];
    relations?: MediaRelation[];
  }

  export type SubtitleSource =
    | { kind: "url"; url: string; headers?: Record<string, string> }
    | { kind: "inline_content"; content: string };

  export interface SubtitleTrack {
    id?: string;
    source: SubtitleSource;
    lang: string;
    label: string;
    format: SubtitleFormat;
    isDefault?: boolean;
  }

  export interface SkipSegment {
    type: SkipSegmentType;
    startMs: number;
    endMs?: number;
    source?: string;
    confidence?: number;
  }

  export interface TorrentMeta {
    infoHash?: string;
    fileIndex?: number;
    filename?: string;
    season?: number;
    episode?: number;
    seeders?: number;
    sizeBytes?: number;
    trackerSource?: string;
    codecs?: string[];
    hdr?: string;
    trackers?: string[];
  }

  export interface StreamCandidate {
    url: string;
    kind: StreamKind;
    quality?: string;
    label: string;
    pluginId?: string;
    pluginName?: string;
    language?: string;
    audioType?: AudioType;
    priority?: number;
    isDefault?: boolean;
    flags?: StreamFlag[];
    headers?: Record<string, string>;
    needsExtractor?: boolean;
    subtitles?: SubtitleTrack[];
    skipSegments?: SkipSegment[];
    torrent?: TorrentMeta;
    debridCache?: {
      cached?: boolean;
      target?: string;
      instantUrl?: string;
    };
  }

  export interface StreamResult {
    streams: StreamCandidate[];
    pluginId?: string;
    pluginName?: string;
    subtitles?: SubtitleTrack[];
    skipSegments?: SkipSegment[];
  }

  export interface HomeSection {
    id: string;
    title: string;
    layout?: HomeSectionLayout;
    items: MediaSummary[];
    nextCursor?: string | null;
  }

  export interface HomeFeed {
    sections: HomeSection[];
  }

  export interface SearchPage {
    items: MediaSummary[];
    hasMore: boolean;
  }

  export interface SubtitleQuery {
    title: string;
    originalTitle?: string;
    year?: number;
    mediaType: MediaType;
    season?: number;
    episode?: number;
    externalIds?: ExternalIds;
    preferredLanguages?: string[];
  }

  export interface SubtitleCandidate {
    id: string;
    lang: string;
    label: string;
    format: SubtitleFormat;
    releaseName?: string;
    sourceName?: string;
    downloads?: number;
    hearingImpaired?: boolean;
  }

  export interface ResolvedSubtitle {
    format: SubtitleFormat;
    source: SubtitleSource;
  }

  export interface DebridAccountStatus {
    target: string;
    label: string;
    isBuiltin: boolean;
    supportsBulkCacheCheck: boolean;
    enabled: boolean;
    authenticated: boolean;
    username?: string;
    email?: string;
    isPremium: boolean;
    expiresAt?: string;
    pointsOrQuota?: string;
    error?: string;
  }

  export type DebridCloudStatus = "queued" | "downloading" | "uploading" | "ready" | "error";

  export interface DebridCloudItem {
    id: string;
    target: string;
    providerLabel: string;
    filename: string;
    infoHash?: string;
    sizeBytes?: number;
    downloadedBytes?: number;
    status: DebridCloudStatus;
    progressPct: number;
    speedBps?: number;
    seeders?: number;
    etaSeconds?: number;
    links: string[];
    addedAt?: string;
  }

  export interface DebridResolveRequest {
    magnetOrHash: string;
    infoHash: string;
    fileIndex?: number;
    filename?: string;
    season?: number;
    episode?: number;
    allowUncachedQueue: boolean;
  }

  export interface ResolvedHttpLink {
    url: string;
    headers?: Record<string, string>;
    filename?: string;
    sizeBytes?: number;
    expiresAt?: string;
  }

  export type DebridResolveOutcome =
    | ({ outcome: "ready" } & ResolvedHttpLink)
    | {
        outcome: "pending_cloud";
        torrentId?: string;
        status: DebridCloudStatus;
        progressPct: number;
        speedBps?: number;
        seeders?: number;
      };

  export interface VesselPlugin {
    getHomeFeed?(cursor?: string | null): Promise<HomeFeed>;
    search?(
      query: string,
      filters: Record<string, string>,
      page: number,
    ): Promise<SearchPage>;
    getDetails?(nativeId: string): Promise<MediaDetail>;
    getSeasonEpisodes?(nativeId: string, seasonId: string): Promise<Episode[]>;
    getStreams?(streamId: string): Promise<StreamResult>;
    searchSubtitles?(query: SubtitleQuery): Promise<SubtitleCandidate[]>;
    resolveSubtitle?(subtitleId: string): Promise<ResolvedSubtitle>;
    getDebridAccountStatus?(): Promise<DebridAccountStatus>;
    checkDebridCached?(hashes: string[]): Promise<Record<string, boolean>>;
    resolveDebridMagnet?(req: DebridResolveRequest): Promise<DebridResolveOutcome>;
    listDebridCloud?(): Promise<DebridCloudItem[]>;
    deleteDebridCloud?(torrentId: string): Promise<void>;
    unrestrictDebridLink?(link: string): Promise<ResolvedHttpLink>;
    renderModule?(
      moduleId: string,
      context: UiModuleRenderContext,
    ): Promise<UiDslDocument | null>;
    onModuleAction?(
      moduleId: string,
      actionId: string,
      payload: Record<string, unknown>,
    ): Promise<UiDslDocument | null>;
  }

  export interface HttpRequestOptions {
    headers?: Record<string, string>;
    timeoutMs?: number;
    followRedirects?: boolean;
  }

  export interface HttpFullRequestOptions extends HttpRequestOptions {
    method: string;
    url: string;
    body?: string | Record<string, unknown>;
  }

  export interface HttpResponse {
    status: number;
    url: string;
    headers: Record<string, string>;
    text(encoding?: string): string;
    json<T = unknown>(): T;
    bytes(): Uint8Array;
  }

  export interface ArchiveEntry {
    name: string;
    bytes: Uint8Array;
    text(encoding?: string): string;
  }

  export interface HtmlElement {
    tagName(): string;
    text(): string;
    ownText(): string;
    html(): string;
    outerHtml(): string;
    attr(name: string): string | null;
    attrs(): Record<string, string>;
    hasClass(name: string): boolean;
    matches(css: string): boolean;
    select(css: string): HtmlElement[];
    selectOne(css: string): HtmlElement | null;
    children(): HtmlElement[];
    parent(): HtmlElement | null;
    next(): HtmlElement | null;
    prev(): HtmlElement | null;
  }

  export interface HtmlDocument {
    html(): string;
    select(css: string): HtmlElement[];
    selectOne(css: string): HtmlElement | null;
  }

  export interface EvalEnvOptions {
    url?: string;
    userAgent?: string;
    cookies?: Record<string, string>;
  }

  export const http: {
    get(url: string, opts?: HttpRequestOptions): Promise<HttpResponse>;
    post(
      url: string,
      body?: string | Record<string, unknown> | null,
      opts?: HttpRequestOptions,
    ): Promise<HttpResponse>;
    request(opts: HttpFullRequestOptions): Promise<HttpResponse>;
  };

  export const html: {
    parse(rawHtml: string): HtmlDocument;
  };

  export const crypto: {
    base64Encode(input: string | Uint8Array): string;
    base64Decode(b64: string): string;
    base64DecodeBytes(b64: string): Uint8Array;
    hexEncode(input: string | Uint8Array): string;
    hexDecode(hex: string): Uint8Array;
    md5(input: string): string;
    sha1(input: string): string;
    sha256(input: string): string;
    hmacSha256(key: string, data: string): string;
    aesEncrypt(
      plain: string,
      key: string,
      iv?: string,
      mode?: "cbc" | "ecb" | "gcm",
    ): string;
    aesDecrypt(
      cipherBase64: string,
      key: string,
      iv?: string,
      mode?: "cbc" | "ecb" | "gcm",
    ): string;
    rc4(data: string, key: string): string;
  };

  export const storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
    getSetting<T = unknown>(key: string): Promise<T | null>;
  };

  /**
   * @deprecated `vessel-plugin-rt` VESSEL_MODULE_SHIM does not re-export `archive` from `"vessel"`.
   * Access `(globalThis as any).vessel.archive` at runtime for ZIP/GZIP/CP1254 decoding.
   */
  export const archive: {
    unzipEntries(bytes: Uint8Array): ArchiveEntry[];
    gunzip(bytes: Uint8Array): Uint8Array;
    decodeText(bytes: Uint8Array, encoding?: string): string;
  };

  export function unpack(packedJs: string): string;

  export function evalWithEnv<T = unknown>(
    script: string,
    env?: EvalEnvOptions,
  ): Promise<T>;

  export function definePlugin<T extends VesselPlugin>(plugin: T): T;
}

declare const vessel: {
  http: typeof import("vessel").http;
  html: typeof import("vessel").html;
  crypto: typeof import("vessel").crypto;
  archive: typeof import("vessel").archive;
  storage: typeof import("vessel").storage;
  unpack: typeof import("vessel").unpack;
  evalWithEnv: typeof import("vessel").evalWithEnv;
  definePlugin: typeof import("vessel").definePlugin;
};
