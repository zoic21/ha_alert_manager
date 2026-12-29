import assert from "node:assert/strict";
import test from "node:test";

import { renderConfigurationYamlContent } from "../frontend-src/components/configuration-yaml.js";
import { newNotificationProfileDraft, renderNotificationProfileDrawer } from "../frontend-src/components/notification-profiles.js";
import { renderRuleYamlEditor } from "../frontend-src/components/rule-editor.js";

const t = (key) => key.endsWith(".yaml_help") ? `${key} <example>` : key;

for (const [editor, key, render] of [
  ["rule", "rules", () => renderRuleYamlEditor({ t, yamlError: "invalid" })],
  ["notification", "notifications", () => renderNotificationProfileDrawer({
    t, draft: newNotificationProfileDraft(), mode: "yaml",
  })],
  ["configuration", "settings", () => renderConfigurationYamlContent({ mode: "yaml" }, "", t)],
]) {
  test(`${editor} YAML help starts collapsed while editing and errors remain visible`, () => {
    const markup = render();
    const [help] = markup.match(/<ha-expansion-panel class="yaml-help"[^>]*>.*?<\/ha-expansion-panel>/s);
    assert.match(help, /header="rules.yaml_help_title"/);
    assert.doesNotMatch(help, / expanded|<ha-code-editor|<example>/);
    assert.ok(help.includes(`${key}.yaml_help &lt;example&gt;`));
    const after = markup.slice(markup.indexOf(help) + help.length);
    assert.ok(after.includes(`id="${editor}-yaml-editor"`));
    if (editor === "rule") assert.match(after, /role="alert">invalid/);
  });
}
