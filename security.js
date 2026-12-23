(function (root) {
    function escapeTrackText(value) {
        return String(value ?? "").replace(/[&<>"']/g, character => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        }[character]));
    }

    function safeTrackImage(value) {
        const source = String(value || "");
        if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(source)) return source;
        if (/^(?:https?:|blob:)/i.test(source)) return source;
        return "empty-photo-artist.png";
    }

    const api = Object.freeze({ escapeTrackText, safeTrackImage });
    root.SoundWaveSecurity = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
