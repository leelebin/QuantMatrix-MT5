const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('local no-login frontend contract', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const authRoutes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'authRoutes.js'), 'utf8');

  test('keeps the inline application script syntactically valid', () => {
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
      .map((match) => match[1])
      .filter((script) => script.trim());

    expect(scripts).toHaveLength(1);
    expect(() => new vm.Script(scripts[0], { filename: 'public/index.html:inline.js' })).not.toThrow();
  });

  test('uses the local-session endpoint only for localhost browser origins', () => {
    expect(html).toContain("function isLocalBrowser()");
    expect(html).toContain("host === 'localhost'");
    expect(html).toContain("host === '127.0.0.1'");
    expect(html).toContain("/api/auth/local-session");
    expect(html).toContain('if (isLocalBrowser()) {\n    startLocalSession();');
    expect(html).toContain("if (isLocalBrowser() && await startLocalSession({ initialize: false }))");
    expect(authRoutes).toContain("router.post('/local-session', createLocalSession);");
  });
});
