/**
 * SocialFormats.ts -- catalog of the social-media post formats the "Criar kits
 * de postagem" (post kits) dialog offers.
 *
 * Sizes are the commonly published pixel dimensions for each placement. They
 * are plain data on purpose: adding a format is one line here, and nothing
 * else (dialog, builder, translations) has to learn about it.
 *
 * `label` is a language-neutral name (a placement + its ratio) so the catalog
 * does not need three translations per entry; only the platform headings and
 * the dialog chrome are translated (see PageTool_Translations.ts).
 */

export type SocialPlatform =
  | 'instagram'
  | 'facebook'
  | 'tiktok'
  | 'x'
  | 'linkedin'
  | 'pinterest'
  | 'youtube';

export interface SocialFormat {
  /** Stable key, also used to remember the user's last selection. */
  key: string;
  platform: SocialPlatform;
  label: string;
  /** Pixels. */
  width: number;
  height: number;
}

/** Platform headings, in the order the dialog lists them. */
export const SOCIAL_PLATFORMS: Array<{ key: SocialPlatform; name: string }> = [
  { key: 'instagram', name: 'Instagram' },
  { key: 'facebook',  name: 'Facebook' },
  { key: 'tiktok',    name: 'TikTok' },
  { key: 'x',         name: 'X (Twitter)' },
  { key: 'linkedin',  name: 'LinkedIn' },
  { key: 'pinterest', name: 'Pinterest' },
  { key: 'youtube',   name: 'YouTube' },
];

export const SOCIAL_FORMATS: SocialFormat[] = [
  { key: 'instagram-square',    platform: 'instagram', label: 'Feed 1:1',           width: 1080, height: 1080 },
  { key: 'instagram-portrait',  platform: 'instagram', label: 'Feed 4:5',           width: 1080, height: 1350 },
  { key: 'instagram-landscape', platform: 'instagram', label: 'Feed 1.91:1',        width: 1080, height: 566 },
  { key: 'instagram-story',     platform: 'instagram', label: 'Stories / Reels 9:16', width: 1080, height: 1920 },

  { key: 'facebook-post',       platform: 'facebook',  label: 'Post 1.91:1',        width: 1200, height: 630 },
  { key: 'facebook-story',      platform: 'facebook',  label: 'Stories 9:16',       width: 1080, height: 1920 },
  { key: 'facebook-cover',      platform: 'facebook',  label: 'Capa',               width: 851,  height: 315 },

  { key: 'tiktok-video',        platform: 'tiktok',    label: 'Vídeo / Capa 9:16',  width: 1080, height: 1920 },

  { key: 'x-post',              platform: 'x',         label: 'Post 16:9',          width: 1600, height: 900 },
  { key: 'x-header',            platform: 'x',         label: 'Cabeçalho 3:1',      width: 1500, height: 500 },

  { key: 'linkedin-post',       platform: 'linkedin',  label: 'Post 1.91:1',        width: 1200, height: 627 },
  { key: 'linkedin-banner',     platform: 'linkedin',  label: 'Banner 4:1',         width: 1584, height: 396 },

  { key: 'pinterest-pin',       platform: 'pinterest', label: 'Pin 2:3',            width: 1000, height: 1500 },

  { key: 'youtube-thumbnail',   platform: 'youtube',   label: 'Miniatura 16:9',     width: 1280, height: 720 },
  { key: 'youtube-banner',      platform: 'youtube',   label: 'Banner 16:9',        width: 2560, height: 1440 },
];
