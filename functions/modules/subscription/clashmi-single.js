import yaml from 'js-yaml';

// Clash Mi uses a short UA for profile refreshes and a longer one for other downloads.
// Match the complete short form, never "mihomo" or "ClashMeta" alone.
export function wantsClashMiSingleGroup(userAgent, params) {
    const setting = params.get('clashmi');
    if (setting !== null) return setting === 'single';
    const ua = userAgent.trim();
    return /^clash[ -]?mi(?:[ /]|$)/i.test(ua) || /^ClashMeta\/([^;\s]+);\s*mihomo\/\1$/i.test(ua);
}

// Clash Mi #631: recent versions skip the extra APNs policy for provider-only
// profiles. An inline provider keeps node data in this response, in MiSub order.
export function singleGroupForClashMi(content) {
    const cfg = yaml.load(content);
    const groups = cfg?.['proxy-groups'];
    const nodes = cfg?.proxies;
    const selector = '🚀 节点选择';
    if (
        !Array.isArray(groups) ||
        groups.length !== 1 ||
        cfg['proxy-providers'] ||
        !Array.isArray(nodes) ||
        !nodes.length ||
        !Array.isArray(cfg.rules)
    )
        return content;

    // Don't change custom policies, node filters that exclude nodes, or other templates.
    const group = groups[0];
    if (
        group?.type !== 'select' ||
        group.name !== selector ||
        group.use ||
        !Array.isArray(group.proxies) ||
        group.proxies.length !== nodes.length ||
        !nodes.every((node, i) => node?.name && node.name === group.proxies[i]) ||
        Object.keys(group).some((key) => !['name', 'type', 'filter', 'proxies'].includes(key))
    )
        return content;

    delete cfg.proxies;
    cfg['proxy-providers'] = { MiSub: { type: 'inline', payload: nodes } };
    cfg['proxy-groups'] = [
        { name: selector, type: 'select', use: ['MiSub'] },
        { name: 'GLOBAL', type: 'select', hidden: true, proxies: [selector] },
    ];
    return yaml.dump(cfg, { lineWidth: -1, noRefs: true });
}
