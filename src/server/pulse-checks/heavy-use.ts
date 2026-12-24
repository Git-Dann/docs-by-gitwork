// Two questions the caching and mobile-data checks have to ask first: does this app load
// pictures from the internet, and does it move anything big? An app that does neither was told
// it needs an image cache and a Wi-Fi-only setting.

/** Pictures fetched from an address, in SwiftUI, UIKit or Flutter. */
const REMOTE_IMAGE =
  /\bAsyncImage\s*\(\s*url\b|\bAsyncImage\s*\(\s*\w+|\bUIImage\s*\(\s*data\s*:|\.kf\.setImage|\bsd_setImage|\bImage\.network\s*\(|\bNetworkImage\s*\(|\bFadeInImage\b/;
/** Bytes that only become a picture: from the network when the same code also fetches. */
const BYTES_ONLY = /\bUIImage\s*\(\s*data\s*:/;

export function loadsRemoteImages(source: string): boolean {
  const named = source.replace(new RegExp(BYTES_ONLY, "g"), "");
  return REMOTE_IMAGE.test(named) || (BYTES_ONLY.test(source) && /\bURLSession\b/.test(source));
}

/** Video or audio, downloads and file uploads: what fills a data allowance. */
const LARGE_TRANSFER =
  /\bAV(?:Queue)?Player\w*|\bAVKit\b|\bVideoPlayer\w*|\bvideo_player\b|\bbetter_player\b|\bchewie\b|\bmedia_kit\b|\bjust_audio\b|\baudioplayers\b|\bExoPlayer\b|\bmedia3\b|\bMediaPlayer\b|\bexpo-(?:av|video|audio)\b|\breact-native-(?:video|track-player|fs|blob-util)\b|\bdownloadTask\b|\bDownloadManager\b|\bdownloadAsync\b|\bcreateDownloadResumable\b|\bflutter_downloader\b|\bbackground_downloader\b|\.download(?:File|Uri|Update)?\s*\(|\buploadTask\b|\buploadAsync\b|\.putFile\s*\(|\bMultipart(?:File|Request|Body)\b|\bmultipart\/form-data\b|\bbackground\s*\(\s*withIdentifier\b/i;

export function movesLargeFiles(...sources: string[]): boolean {
  return sources.some((s) => LARGE_TRANSFER.test(s));
}

export const NO_LARGE_TRANSFERS = "No video, downloads or file uploads were found, so there is nothing large to hold back on mobile data.";
export const NO_REMOTE_IMAGES = "The code read loads no pictures from the internet, so there is nothing to cache.";
