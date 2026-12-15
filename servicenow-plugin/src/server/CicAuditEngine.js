var CicAuditEngine = Class.create();
CicAuditEngine.prototype = {
    initialize: function () {
        this.BATCH_SIZE = 250;
        this.SAFE_TABLES = {
            cmdb_ci: true,
            cmdb_ci_server: true,
            cmdb_ci_linux_server: true,
            cmdb_ci_win_server: true,
            cmdb_ci_db_instance: true,
            cmdb_ci_business_app: true,
            cmdb_ci_service_business: true,
            cmdb_ci_service_discovered: true,
            cmdb_ci_service_technical: true,
            service_offering: true
        };
    },

    /**
     * Detects RaptorDB vs MariaDB/MySQL behavior profile for strict typing and batching.
     */
    detectDatabaseProfile: function () {
        var configured = String(gs.getProperty('x_1900530_ci_compa.db_engine', 'auto')).toLowerCase();
        if (configured === 'raptordb' || configured === 'mariadb') {
            return configured;
        }
        var rdbms = String(gs.getProperty('glide.db.rdbms', '')).toLowerCase();
        if (rdbms.indexOf('postgres') !== -1 || rdbms.indexOf('raptor') !== -1) {
            return 'raptordb';
        }
        return 'mariadb';
    },

    /**
     * Returns 100% exact table count via GlideAggregate without REST pagination limits.
     */
    countExact: function (tableName, encodedQuery) {
        var tbl = String(tableName || 'cmdb_ci');
        if (!this.SAFE_TABLES[tbl] && tbl.indexOf('cmdb_ci') !== 0 && tbl !== 'cmdb_rel_ci') {
            return 0;
        }
        var ga = new GlideAggregate(tbl);
        if (encodedQuery) {
            ga.addEncodedQuery(String(encodedQuery));
        }
        ga.addAggregate('COUNT');
        ga.query();
        if (ga.next()) {
            return parseInt(String(ga.getAggregate('COUNT') || '0'), 10) || 0;
        }
        return 0;
    },

    listBlueprints: function () {
        var out = [];
        var gr = new GlideRecord('x_1900530_ci_compa_blueprint');
        gr.orderBy('name');
        gr.setLimit(200);
        gr.query();
        while (gr.next()) {
            out.push({
                sys_id: String(gr.getUniqueValue()),
                name: String(gr.getValue('name') || ''),
                csdm_stage: String(gr.getValue('csdm_stage') || 'Foundation'),
                framework_family: String(gr.getValue('framework_family') || 'CSDM 5'),
                target_table: String(gr.getValue('target_table') || 'cmdb_ci'),
                active: gr.getValue('active') === '1' || gr.getValue('active') === true,
                last_compliance_pct: parseInt(String(gr.getValue('last_compliance_pct') || '0'), 10) || 0
            });
        }
        return out;
    },

    runAllActiveBlueprints: function () {
        var results = [];
        var gr = new GlideRecord('x_1900530_ci_compa_blueprint');
        gr.addActiveQuery();
        gr.setLimit(100);
        gr.query();
        while (gr.next()) {
            results.push(this.runBlueprintAudit(String(gr.getUniqueValue())));
        }
        return results;
    },

    /**
     * Evaluates 100% of matching records using GlideAggregate and keyset cursor batching
     * so RaptorDB stays strictly typed and MariaDB avoids semaphore/table locks.
     */
    runBlueprintAudit: function (blueprintSysId) {
        var bp = new GlideRecord('x_1900530_ci_compa_blueprint');
        if (!bp.get(String(blueprintSysId))) {
            return { error: 'Blueprint not found' };
        }
        var targetTable = String(bp.getValue('target_table') || 'cmdb_ci');
        var encodedQuery = String(bp.getValue('encoded_condition') || '');
        var rules = [];
        try {
            rules = JSON.parse(String(bp.getValue('rules_json') || '[]'));
        } catch (e) {
            rules = [];
        }

        var dbProfile = this.detectDatabaseProfile();
        var exactUniverse = this.countExact(targetTable, encodedQuery);
        var evaluated = 0;
        var passCount = 0;
        var failCount = 0;
        var blastRadiusScore = 0;
        var taskDrafts = [];
        var lastSysId = '';
        var keepPaging = true;

        while (keepPaging) {
            var ci = new GlideRecord(targetTable);
            if (encodedQuery) {
                ci.addEncodedQuery(encodedQuery);
            }
            if (lastSysId) {
                ci.addQuery('sys_id', '>', String(lastSysId));
            }
            ci.orderBy('sys_id');
            ci.setLimit(this.BATCH_SIZE);
            ci.query();

            var batchRows = 0;
            while (ci.next()) {
                batchRows += 1;
                lastSysId = String(ci.getUniqueValue());
                evaluated += 1;

                var ciMissing = [];
                for (var r = 0; r < rules.length; r++) {
                    var rule = rules[r];
                    var fieldName = String(rule.field || '');
                    if (!fieldName) continue;
                    var val = String(ci.getValue(fieldName) || '');
                    var ok = val.length > 0;
                    if (ok && rule.ruleType === 'active_owner' && ci.owned_by && ci.owned_by.active !== undefined) {
                        ok = ci.owned_by.active === true || String(ci.owned_by.active) === 'true' || String(ci.owned_by.active) === '1';
                    }
                    if (ok) {
                        passCount += 1;
                    } else {
                        failCount += 1;
                        blastRadiusScore += rule.severity === 'critical' ? 3 : 1;
                        ciMissing.push(String(rule.plainEnglishFix || ('Populate ' + fieldName)));
                    }
                }

                if (ciMissing.length > 0 && taskDrafts.length < 500) {
                    taskDrafts.push({
                        ci_sys_id: lastSysId,
                        ci_name: String(ci.getValue('name') || lastSysId),
                        ci_class: String(ci.getValue('sys_class_name') || targetTable),
                        assigned_owner: String(ci.getValue('owned_by') || ''),
                        support_group: String(ci.getValue('support_group') || ''),
                        plain_english_title: String(ci.getValue('name') || lastSysId) + ': ' + ciMissing[0],
                        recommended_fix: ciMissing.join(' '),
                        impact_score: ciMissing.length * 15
                    });
                }
            }

            if (batchRows < this.BATCH_SIZE) {
                keepPaging = false;
            }
        }

        var totalChecks = passCount + failCount;
        var compliancePct = totalChecks > 0 ? Math.round((passCount * 100) / totalChecks) : 100;
        var roi = new x_1900530_ci_compa.CicRoiCalculator().compute(targetTable);

        var runGr = new GlideRecord('x_1900530_ci_compa_audit_run');
        runGr.initialize();
        runGr.setValue('blueprint', String(bp.getUniqueValue()));
        runGr.setValue('exact_universe_count', parseInt(String(exactUniverse), 10));
        runGr.setValue('evaluated_count', parseInt(String(evaluated), 10));
        runGr.setValue('compliance_pct', parseInt(String(compliancePct), 10));
        runGr.setValue('pass_count', parseInt(String(passCount), 10));
        runGr.setValue('fail_count', parseInt(String(failCount), 10));
        runGr.setValue('blast_radius_score', parseInt(String(blastRadiusScore), 10));
        if (roi.ciLinkedMttrMin !== null) runGr.setValue('ci_linked_mttr_min', parseInt(String(Math.round(roi.ciLinkedMttrMin)), 10));
        if (roi.unlinkedMttrMin !== null) runGr.setValue('unlinked_mttr_min', parseInt(String(Math.round(roi.unlinkedMttrMin)), 10));
        if (roi.estimatedAnnualRoiUsd !== null) runGr.setValue('estimated_roi_usd', parseInt(String(Math.round(roi.estimatedAnnualRoiUsd)), 10));
        runGr.setValue('db_profile', dbProfile);
        runGr.setValue('summary_json', JSON.stringify(roi));
        var runId = String(runGr.insert());

        bp.setValue('last_compliance_pct', parseInt(String(compliancePct), 10));
        bp.update();

        for (var t = 0; t < taskDrafts.length; t++) {
            var td = taskDrafts[t];
            var taskGr = new GlideRecord('x_1900530_ci_compa_audit_task');
            taskGr.initialize();
            taskGr.setValue('audit_run', runId);
            taskGr.setValue('blueprint', String(bp.getUniqueValue()));
            taskGr.setValue('ci_sys_id', td.ci_sys_id);
            taskGr.setValue('ci_name', td.ci_name);
            taskGr.setValue('ci_class', td.ci_class);
            if (td.assigned_owner) taskGr.setValue('assigned_owner', td.assigned_owner);
            if (td.support_group) taskGr.setValue('support_group', td.support_group);
            taskGr.setValue('plain_english_title', td.plain_english_title);
            taskGr.setValue('recommended_fix', td.recommended_fix);
            taskGr.setValue('impact_score', parseInt(String(td.impact_score), 10));
            taskGr.setValue('status', 'open');
            taskGr.insert();
        }

        return {
            audit_run_id: runId,
            exact_universe_count: exactUniverse,
            evaluated_count: evaluated,
            compliance_pct: compliancePct,
            blast_radius_score: blastRadiusScore,
            db_profile: dbProfile,
            roi: roi
        };
    },

    listMyActionableTasks: function () {
        var userId = String(gs.getUserID());
        var tasks = [];
        var gr = new GlideRecord('x_1900530_ci_compa_audit_task');
        gr.addQuery('status', '!=', 'resolved');
        var qc = gr.addQuery('assigned_owner', userId);
        qc.addOrCondition('support_group', 'DYNAMIC', 'd6435e965f510100a9ad2572f2b47744');
        gr.orderByDesc('impact_score');
        gr.setLimit(200);
        gr.query();
        while (gr.next()) {
            tasks.push({
                sys_id: String(gr.getUniqueValue()),
                ci_sys_id: String(gr.getValue('ci_sys_id') || ''),
                ci_name: String(gr.getValue('ci_name') || ''),
                ci_class: String(gr.getValue('ci_class') || ''),
                severity: String(gr.getValue('severity') || 'high'),
                plain_english_title: String(gr.getValue('plain_english_title') || ''),
                recommended_fix: String(gr.getValue('recommended_fix') || ''),
                impact_score: parseInt(String(gr.getValue('impact_score') || '0'), 10) || 0,
                status: String(gr.getValue('status') || 'open')
            });
        }
        return tasks;
    },

    type: 'CicAuditEngine'
};
