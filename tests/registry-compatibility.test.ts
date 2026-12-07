import { readFileSync } from "node:fs";
import { checkEnvCompatibility } from "@emdash-cms/registry-client/env";
import ts from "typescript";
import { expect, it } from "vitest";
import core from "../packages/sandboxed/package.json";

it("admits the supported Core host versions at the registry install gate", () => {
  const file = new URL("../packages/sandboxed/emdash-plugin.jsonc", import.meta.url);
  const manifest = ts.parseConfigFileTextToJson(file.pathname, readFileSync(file, "utf8"));
  expect(manifest.error).toBeUndefined();
  const requires = manifest.config.release.requires;
  expect(requires["env:emdash"]).toBe(core.peerDependencies.emdash);
  for (const host of ["1.3.1", "1.3.2", "1.5.0", "1.5.1", "1.6.0", "1.6.1", "1.7.0", "1.7.1"]) {
    expect(checkEnvCompatibility(requires, { "env:emdash": host })).toEqual([]);
  }
  for (const host of ["1.3.0", "1.4.0", "1.8.0"]) {
    expect(checkEnvCompatibility(requires, { "env:emdash": host })).toHaveLength(1);
  }
});
