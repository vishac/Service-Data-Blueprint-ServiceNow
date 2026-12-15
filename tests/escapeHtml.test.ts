import { test } from 'node:test';
import assert from 'node:assert/strict';

// ExportModal.tsx imports React/lucide; only the pure helper is needed here.
test('export report escapes CI fields', async () => {
  const { escapeHtml } = await import('../src/components/ui/ExportModal.tsx');
  assert.equal(
    escapeHtml('qa <img src=x onerror=alert(1)> "q" \'s\' & co'),
    'qa &lt;img src=x onerror=alert(1)&gt; &quot;q&quot; &#39;s&#39; &amp; co',
  );
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(3), '3');
});
