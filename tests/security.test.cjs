const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeTrackText, safeTrackImage } = require('../security.js');

test('track metadata escapes HTML text and attribute delimiters', () => {
    assert.equal(
        escapeTrackText('<img src=x onerror="alert(1)"> & \''),
        '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;'
    );
});

test('cover URL accepts supported image sources', () => {
    assert.equal(safeTrackImage('https://cdn.example.test/cover.png'), 'https://cdn.example.test/cover.png');
    assert.equal(safeTrackImage('http://cdn.example.test/cover.jpg'), 'http://cdn.example.test/cover.jpg');
    assert.equal(safeTrackImage('blob:https://example.test/123'), 'blob:https://example.test/123');
    assert.equal(safeTrackImage('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
});

test('cover URL rejects scriptable and unsupported data schemes', () => {
    for (const value of [
        'javascript:alert(1)',
        'data:text/html;base64,AAAA',
        'data:image/svg+xml;base64,AAAA',
        '//attacker.example/image.png',
        'file:///etc/passwd'
    ]) {
        assert.equal(safeTrackImage(value), 'empty-photo-artist.png');
    }
});
