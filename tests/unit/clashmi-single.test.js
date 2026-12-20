import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import {
    wantsClashMiSingleGroup,
    singleGroupForClashMi,
} from '../../functions/modules/subscription/clashmi-single.js';

const selector = '🚀 节点选择';
const nodes = ['香港06', '香港07'].map((name) => ({ name, type: 'direct' }));
const profile = {
    proxies: nodes,
    'proxy-groups': [
        { name: selector, type: 'select', filter: '.*', proxies: nodes.map((n) => n.name) },
    ],
    rules: ['DOMAIN,example.org,DIRECT', 'MATCH,' + selector],
    dns: { enable: true },
};

describe('Clash Mi single selector', () => {
    it.each([
        'ClashMi/1.0.35 platform/ios ClashMeta/1.19.33; mihomo/1.19.33',
        'Clash Mi',
        'clashmi',
        'ClashMeta/v1.19.33; mihomo/v1.19.33',
    ])('detects %s', (ua) => {
        expect(wantsClashMiSingleGroup(ua, new URLSearchParams())).toBe(true);
        expect(wantsClashMiSingleGroup(ua, new URLSearchParams('clashmi=off'))).toBe(false);
    });
    it.each([
        'FlClash/0.8',
        'Clash.Meta/1.19.33',
        'mihomo/1.19.33',
        'Shadowrocket',
        'ClashMeta/1; mihomo/2',
        'Other ClashMeta/1; mihomo/1',
        'ClashMini',
    ])('leaves %s alone', (ua) => {
        expect(wantsClashMiSingleGroup(ua, new URLSearchParams())).toBe(false);
        expect(wantsClashMiSingleGroup(ua, new URLSearchParams('clashmi=single'))).toBe(true);
    });
    it('keeps the ordered nodes and original rules and hides GLOBAL', () => {
        const output = singleGroupForClashMi(yaml.dump(profile));
        const cfg = yaml.load(output);
        expect(cfg.proxies).toBeUndefined();
        expect(cfg['proxy-providers']).toEqual({ MiSub: { type: 'inline', payload: nodes } });
        expect(cfg['proxy-groups']).toEqual([
            { name: selector, type: 'select', use: ['MiSub'] },
            { name: 'GLOBAL', type: 'select', hidden: true, proxies: [selector] },
        ]);
        expect(cfg.rules).toEqual(profile.rules);
        expect(cfg.dns).toEqual(profile.dns);
        expect(singleGroupForClashMi(output)).toBe(output);
    });
    it('does not replace other templates or expose filtered nodes', () => {
        for (const extra of [
            { 'proxy-providers': {} },
            { proxies: [...nodes, { name: 'private' }] },
            { 'proxy-groups': [...profile['proxy-groups'], { name: 'custom' }] },
            { proxies: [] },
        ]) {
            const original = yaml.dump({ ...profile, ...extra });
            expect(singleGroupForClashMi(original)).toBe(original);
        }
    });
});
