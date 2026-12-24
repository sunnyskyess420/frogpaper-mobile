// Web-only helper: turn in-memory image bytes into a browser download.
// There is no app gallery or file picker on the web platform - the browser
// decides where files land (usually the Downloads folder, or whatever the
// user configured for that site in their browser settings).
//
// Only ever called behind Platform.OS === 'web' guards, so Node check
// scripts never touch document/URL/atob.
export function downloadBase64Image({ data, mime = 'image/jpeg', filename }) {
  if (typeof document === 'undefined' || typeof atob === 'undefined') {
    return false;
  }
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename || 'frogpaper-image.jpg';
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser a moment to start the download before releasing.
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 8000);
    return true;
  } catch (err) {
    return false;
  }
}
