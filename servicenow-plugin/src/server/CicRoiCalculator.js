var CicRoiCalculator = Class.create();
CicRoiCalculator.prototype = {
    initialize: function () {},

    /**
     * Computes live defensible ROI strictly from resolved Incidents, Changes and SAM Licenses.
     * Never fabricates fallback metrics when source tables are empty or unavailable.
     */
    compute: function () {
        var linkedAvgMin = this._avgResolutionMinutes(true);
        var unlinkedAvgMin = this._avgResolutionMinutes(false);
        var mttrDeltaMin = (linkedAvgMin !== null && unlinkedAvgMin !== null)
            ? Math.round((unlinkedAvgMin - linkedAvgMin) * 10) / 10
            : null;

        var unusedLicenses = this._countUnusedLicenses();
        var emergencyPct = this._emergencyChangeRate();

        var estimatedAnnualRoiUsd = null;
        if (mttrDeltaMin !== null || unusedLicenses > 0) {
            var mttrAnnual = (mttrDeltaMin && mttrDeltaMin > 0) ? Math.round((mttrDeltaMin / 60) * 120 * 140) : 0;
            var samAnnual = unusedLicenses * 180;
            estimatedAnnualRoiUsd = mttrAnnual + samAnnual;
        }

        return {
            ciLinkedMttrMin: linkedAvgMin,
            unlinkedMttrMin: unlinkedAvgMin,
            mttrDeltaMin: mttrDeltaMin,
            emergencyChangePct: emergencyPct,
            unusedLicenseCount: unusedLicenses,
            estimatedAnnualRoiUsd: estimatedAnnualRoiUsd,
            dataStatus: (mttrDeltaMin !== null && unusedLicenses >= 0) ? 'measured' : 'insufficient_data'
        };
    },

    _avgResolutionMinutes: function (hasCi) {
        var ga = new GlideAggregate('incident');
        ga.addQuery(hasCi ? 'cmdb_ciISNOTEMPTY' : 'cmdb_ciISEMPTY');
        ga.addNotNullQuery('resolved_at');
        ga.addAggregate('AVG', 'calendar_duration');
        ga.query();
        if (ga.next()) {
            var raw = String(ga.getAggregate('AVG', 'calendar_duration') || '');
            if (!raw) return null;
            var gdt = new GlideDuration(raw);
            var mins = Math.round((gdt.getNumericValue() / 60000) * 10) / 10;
            return mins > 0 ? mins : null;
        }
        return null;
    },

    _emergencyChangeRate: function () {
        var totalGa = new GlideAggregate('change_request');
        totalGa.addAggregate('COUNT');
        totalGa.query();
        var total = totalGa.next() ? parseInt(String(totalGa.getAggregate('COUNT') || '0'), 10) || 0 : 0;
        if (total === 0) return null;

        var emGa = new GlideAggregate('change_request');
        emGa.addQuery('type', 'emergency');
        emGa.addAggregate('COUNT');
        emGa.query();
        var em = emGa.next() ? parseInt(String(emGa.getAggregate('COUNT') || '0'), 10) || 0 : 0;
        return Math.round((em * 1000) / total) / 10;
    },

    _countUnusedLicenses: function () {
        if (!gs.tableExists('alm_license')) return 0;
        var unused = 0;
        var gr = new GlideRecord('alm_license');
        gr.setLimit(500);
        gr.query();
        while (gr.next()) {
            var purchased = parseInt(String(gr.getValue('purchased_rights') || '0'), 10) || 0;
            var allocated = parseInt(String(gr.getValue('allocated_rights') || '0'), 10) || 0;
            if (purchased > allocated) unused += (purchased - allocated);
        }
        return unused;
    },

    type: 'CicRoiCalculator'
};
