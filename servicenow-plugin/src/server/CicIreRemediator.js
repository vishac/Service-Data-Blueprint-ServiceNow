var CicIreRemediator = Class.create();
CicIreRemediator.prototype = {
    initialize: function () {
        this.ALLOWED_FIELDS = {
            owned_by: true,
            support_group: true,
            managed_by_group: true,
            environment: true,
            cost_center: true,
            busines_criticality: true,
            life_cycle_stage: true,
            life_cycle_stage_status: true
        };
    },

    isAssessmentModeLocked: function () {
        return String(gs.getProperty('x_1900530_ci_compa.assessment_mode', 'true')).toLowerCase() === 'true';
    },

    _buildIrePayload: function (input) {
        var className = String(input.class_name || 'cmdb_ci');
        var ciSysId = String(input.ci_sys_id || '');
        var values = { sys_id: ciSysId };
        var updates = input.values || {};
        for (var k in updates) {
            if (Object.prototype.hasOwnProperty.call(updates, k) && this.ALLOWED_FIELDS[k]) {
                values[k] = String(updates[k] || '');
            }
        }
        return JSON.stringify({
            items: [{ className: className, values: values }]
        });
    },

    previewFix: function (input) {
        var payload = this._buildIrePayload(input);
        var raw = sn_cmdb.IdentificationEngine.identifyCI(payload);
        return {
            dry_run: true,
            assessment_mode_locked: this.isAssessmentModeLocked(),
            ire_result: JSON.parse(String(raw || '{}'))
        };
    },

    applyFix: function (input) {
        if (this.isAssessmentModeLocked()) {
            return {
                ok: false,
                blocked: true,
                reason: 'CI Compass Assessment Mode is active (x_1900530_ci_compa.assessment_mode = true). Writes are disabled.'
            };
        }
        var payload = this._buildIrePayload(input);
        var raw = sn_cmdb.IdentificationEngine.createOrUpdateCI('CI Compass', payload);
        var parsed = JSON.parse(String(raw || '{}'));
        var taskSysId = String(input.task_sys_id || '');
        if (taskSysId) {
            var taskGr = new GlideRecord('x_1900530_ci_compa_audit_task');
            if (taskGr.get(taskSysId)) {
                taskGr.setValue('status', 'resolved');
                taskGr.update();
            }
        }
        return {
            ok: true,
            dry_run: false,
            ire_result: parsed
        };
    },

    type: 'CicIreRemediator'
};
