import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleLines, visibleText } from "../src/echo/visible-text.ts";

test("returns title, hidden preview and body in document order", () => {
  const html = `<!DOCTYPE html><html><head><title>The title</title>
    <style>p > a { color: red }</style></head>
    <body><div style="display:none">Preview line</div>
    <script>var x = "<p>no</p>";</script><p>Body</p><p>text</p></body></html>`;
  assert.equal(visibleText(html), "The title Preview line Body text");
});

test("joins inline tags and comments without adding spaces", () => {
  const html = '<p>Hi <!-- -->A<b><i>sh</i></b>a<!-- -->, <a title="a > b">open</a><br/>now</p>';
  assert.equal(visibleText(html), "Hi Asha, open now");
});

test("decodes named and numeric entities once", () => {
  const html = "<p>O&#x27;Brien &amp; co&nbsp;&#8212; &quot;x&quot; &lt;b&gt; &amp;lt;</p>";
  assert.equal(visibleText(html), 'O\'Brien & co — "x" <b> &lt;');
  assert.equal(visibleText("&unknown; &#99999999;"), "&unknown; &#99999999;");
});

test("gives one line for each block", () => {
  const html = `<div>Hi
    <b>Asha</b></div><p>one<br>two</p>before<style>p { color: red }</style>after
    <p>O&#x27;Brien &amp;lt;</p><p> </p><p>1 < 2</p><p>a&#10;b</p>`;
  assert.deepEqual(visibleLines(html), ["Hi Asha", "one", "two", "before", "after", "O'Brien &lt;", "1 < 2", "a b"]);
});

test("copes with stray and unclosed markup", () => {
  assert.equal(visibleText("1 < 2"), "1 < 2");
  assert.equal(visibleText("a<!-- never closed"), "a");
  assert.equal(visibleText('a<p class="never closed'), "a");
  assert.equal(visibleText("a<style>never closed"), "a");
});
