/**
 * A short film among an occasion's pictures (the lighting of the candles):
 * uploaded to the occasion's gallery like a picture, played - silent, round
 * and round - in the frame of pictures (occasionPictures), never a background.
 * Known by its address: the uploads keep the file's own ending.
 */
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
/** The largest film the storage takes (the community-video bucket, 20261207100000). */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export const isVideo = (src: string) => /\.(mp4|webm|m4v)(?:[?#]|$)/i.test(src);

/** The pictures of a list, without its films: what a background or a card can show. */
export const stillPictures = (list: string[]) => list.filter((p) => !isVideo(p));
