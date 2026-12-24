// Web share: the Web Share API can hand the image file to whatever the
// browser offers (AirDrop, Messages, mail, save-to-files). Where file
// sharing is unsupported (most desktop browsers), fall back to a normal
// download so the tap still does something useful.
function fileNameFrom(uri, fallback) {
  try {
    const last = String(uri).split('/').pop() || '';
    const clean = decodeURIComponent(last.split('?')[0]);
    return clean || fallback;
  } catch (err) {
    return fallback;
  }
}

function downloadBlob(blob, name) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 8000);
}

export async function shareWallpaper(remoteOrLocalUri, filename) {
  try {
    if (!remoteOrLocalUri) {
      return { ok: false, message: 'There is nothing to share.' };
    }
    const response = await fetch(remoteOrLocalUri);
    if (!response.ok) {
      return { ok: false, message: `Could not load the image (HTTP ${response.status}).` };
    }
    const blob = await response.blob();
    const name = filename || fileNameFrom(remoteOrLocalUri, 'frogpaper-wallpaper.jpg');
    const file = new File([blob], name, { type: blob.type || 'image/jpeg' });

    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'FrogPaper wallpaper' });
        return { ok: true };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { ok: false, message: 'Sharing cancelled.' };
        }
        // Any other share failure still leaves the download fallback.
      }
    }

    downloadBlob(blob, name);
    return {
      ok: true,
      message: 'Downloaded - share it from your downloads folder.',
    };
  } catch (err) {
    return { ok: false, message: (err && err.message) || 'Could not share that image.' };
  }
}

export default { shareWallpaper };
