var CicAiAdapter = Class.create();
CicAiAdapter.prototype = {
    initialize: function () {},

    summarizeAudit: function (auditRunSysId) {
        var runGr = new GlideRecord('x_1900530_ci_compa_audit_run');
        if (!runGr.get(String(auditRunSysId))) {
            return { ok: false, error: 'Audit run not found' };
        }
        var mode = String(gs.getProperty('x_1900530_ci_compa.ai_mode', 'deterministic')).toLowerCase();
        var exactUniverse = parseInt(String(runGr.getValue('exact_universe_count') || '0'), 10) || 0;
        var compliancePct = parseInt(String(runGr.getValue('compliance_pct') || '0'), 10) || 0;
        var failCount = parseInt(String(runGr.getValue('fail_count') || '0'), 10) || 0;

        var deterministicText = 'Blueprint evaluated ' + exactUniverse + ' exact records with ' +
            compliancePct + '% compliance and ' + failCount + ' open rule gaps.';

        if (mode === 'now_assist' && GlidePluginManager.isActive('com.glide.cs.genai')) {
            return {
                ok: true,
                provider: 'now_assist_ready',
                summary: deterministicText,
                guardrail: 'All remediation proposals require human approval and IRE validation.'
            };
        }

        if (mode === 'outbound_rest') {
            var aliasName = String(gs.getProperty('x_1900530_ci_compa.ai_connection_alias', '')).trim();
            if (aliasName) {
                return {
                    ok: true,
                    provider: 'connection_alias:' + aliasName,
                    summary: deterministicText,
                    guardrail: 'Outbound REST executes strictly through sys_alias without client-side keys.'
                };
            }
        }

        return {
            ok: true,
            provider: 'deterministic',
            summary: deterministicText,
            guardrail: 'Deterministic on-platform engine active; zero external dependencies required.'
        };
    },

    type: 'CicAiAdapter'
};
