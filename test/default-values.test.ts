import assert from "node:assert/strict";
import { test } from "node:test";
import { extractSampleDefaults } from "../src/default-values.ts";

const TEMPLATE = `
import { Text } from '../components';

export const InviteEmail = ({
  inviterName = 'Lucas Smith',
  role,
  assetBaseUrl = 'http://localhost:3002',
  note = \`plain\`,
  nested: renamed = "O\\'Brien",
  // comment = 'no'
  onClick = () => { const a = 'no'; },
}: InviteEmailProps & Partial<BrandingProps>) => {
  const body = 'not a default';
`;

test("reads the defaults of a destructured parameter list", () => {
  assert.deepEqual(extractSampleDefaults(TEMPLATE), [
    "Lucas Smith",
    "http://localhost:3002",
    "plain",
    "O'Brien",
  ]);
});

test("reads function declarations and typed arrows, once each, in order", () => {
  const source = `
    function Header({ title = 'Welcome' /* = 'no' */, size = 'large' as const }: Props) {}
    export default function ({ again = 'Welcome' }) {}
    const Footer = async ({ line = "a\\nb" }: Props): Promise<{ ok: boolean }> => null;
  `;
  assert.deepEqual(extractSampleDefaults(source), ["Welcome", "large", "a\nb"]);
});

test("ignores strings that are not parameter defaults", () => {
  const source = `
    const x = 'no';
    const y = ({ a: 'no' });
    const z = ({ a = 'no' }): void;
    const Email = ({
      link = \`\${base}/{x}\`,
      full = 'no' + suffix,
      deep: { inner = 'no' },
      same = value === 'no',
    }) => <Text title="no">Don't use 'quotes' {link}</Text>;
  `;
  assert.deepEqual(extractSampleDefaults(source), []);
});

test("keeps going past unfinished quotes, comments and escapes", () => {
  assert.deepEqual(extractSampleDefaults("const A = ({ a = 'x\\u00e9' }) => a; `open"), ["x\\u00e9"]);
  assert.deepEqual(extractSampleDefaults("const A = ({ a = 'x' "), []);
  assert.deepEqual(extractSampleDefaults("/* const A = ({ a = 'x' }) => a"), []);
});
