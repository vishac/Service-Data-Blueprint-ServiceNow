import type {
  BlastRadiusAnalysis,
  CiRelationship,
  ConfigurationItem,
  PdiOperationalData,
} from '../types/csdm.ts';

export function computeBlastRadiusFromSnapshot(params: {
  ciId: string;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData: PdiOperationalData;
}): BlastRadiusAnalysis | null {
  const { ciId, cis, relationships, operationalData } = params;
  const rootCi = cis.find((c) => c.id === ciId);
  if (!rootCi) return null;

  // Traverse upstream (who depends on rootCi)
  const upstreamCis = new Set<string>();
  const upQueue = [rootCi.id];
  let upDepth = 0;

  while (upQueue.length > 0) {
    const levelSize = upQueue.length;
    for (let i = 0; i < levelSize; i++) {
      const curr = upQueue.shift()!;
      for (const rel of relationships) {
        if (rel.targetId === curr && rel.sourceId !== rootCi.id && !upstreamCis.has(rel.sourceId)) {
          upstreamCis.add(rel.sourceId);
          upQueue.push(rel.sourceId);
        }
      }
    }
    if (upQueue.length > 0) upDepth++;
  }

  // Traverse downstream (what rootCi depends on)
  const downstreamCis = new Set<string>();
  const downQueue = [rootCi.id];
  let downDepth = 0;
  while (downQueue.length > 0) {
    const levelSize = downQueue.length;
    for (let i = 0; i < levelSize; i++) {
      const curr = downQueue.shift()!;
      for (const rel of relationships) {
        if (rel.sourceId === curr && rel.targetId !== rootCi.id && !downstreamCis.has(rel.targetId)) {
          downstreamCis.add(rel.targetId);
          downQueue.push(rel.targetId);
        }
      }
    }
    if (downQueue.length > 0) downDepth++;
  }

  const impactedList = cis.filter((c) => upstreamCis.has(c.id));
  const businessServices = impactedList.filter(
    (c) => c.category === 'business_service' || c.category === 'business_service_offering',
  );
  const businessApplications = impactedList.filter((c) => c.category === 'business_application');
  const applicationServices = impactedList.filter(
    (c) => c.category === 'application_service' || c.category === 'technical_service',
  );
  const downstreamList = cis.filter((c) => downstreamCis.has(c.id));

  const blastScopeIds = new Set<string>([rootCi.id, ...upstreamCis, ...downstreamCis]);

  const activeIncidents = (operationalData.incidents || []).filter((inc) => {
    const s = inc.state.toLowerCase();
    if (s.includes('closed') || s.includes('resolved') || s.includes('cancel')) return false;
    return (
      (inc.cmdbCiId && blastScopeIds.has(inc.cmdbCiId)) ||
      (inc.businessServiceId && blastScopeIds.has(inc.businessServiceId))
    );
  });

  const openAlerts = (operationalData.alerts || []).filter((al) => {
    if (al.state.toLowerCase().includes('closed')) return false;
    return Boolean(al.cmdbCiId && blastScopeIds.has(al.cmdbCiId));
  });

  const scheduledChanges = (operationalData.changes || []).filter((ch) => {
    if (ch.state.toLowerCase().includes('closed')) return false;
    return Boolean(ch.cmdbCiId && blastScopeIds.has(ch.cmdbCiId));
  });

  const openProblems = (operationalData.problems || []).filter((pr) => {
    if (pr.state.toLowerCase().includes('closed')) return false;
    return Boolean(pr.cmdbCiId && blastScopeIds.has(pr.cmdbCiId));
  });

  const scopeNames = new Set(
    [rootCi, ...impactedList, ...downstreamList].map((c) => c.name.toLowerCase()),
  );

  const knowledgeArticles = (operationalData.knowledgeArticles || []).filter(
    (kb) =>
      (kb.cmdbCiId && blastScopeIds.has(kb.cmdbCiId)) ||
      (kb.cmdbCiName && scopeNames.has(kb.cmdbCiName.toLowerCase())),
  );

  const matchedSubscribers = (operationalData.subscribers || []).filter(
    (sub) =>
      (sub.serviceId && blastScopeIds.has(sub.serviceId)) ||
      (sub.offeringId && blastScopeIds.has(sub.offeringId)) ||
      (sub.serviceName && scopeNames.has(sub.serviceName.toLowerCase())) ||
      (sub.offeringName && scopeNames.has(sub.offeringName.toLowerCase())),
  );

  const locMap = new Map<
    string,
    { id: string; name: string; city?: string; country?: string; ciCount: number; subscriberCount: number }
  >();
  const allLocationsById = new Map((operationalData.locations || []).map((l) => [l.sysId, l]));
  const allLocationsByName = new Map(
    (operationalData.locations || []).map((l) => [l.name.toLowerCase(), l]),
  );
  for (const c of [rootCi, ...impactedList, ...downstreamList]) {
    const locName = String(c.attributes?.location || c.attributes?.locationName || '').trim();
    const locId = String(c.attributes?.locationId || '').trim();
    const matched = (locId && allLocationsById.get(locId)) || (locName && allLocationsByName.get(locName.toLowerCase()));
    const key = matched ? matched.name : locName;
    if (!key) continue;
    const cur = locMap.get(key) || {
      id: matched?.sysId || key,
      name: key,
      city: matched?.city,
      country: matched?.country,
      ciCount: 0,
      subscriberCount: 0,
    };
    cur.ciCount += 1;
    locMap.set(key, cur);
  }
  const deptCounts = new Map<string, number>();
  const subLocCounts = new Map<string, number>();
  for (const sub of matchedSubscribers) {
    if (sub.departmentName) {
      deptCounts.set(sub.departmentName, (deptCounts.get(sub.departmentName) || 0) + Math.max(1, sub.userCountEstimate || 1));
    }
    if (!sub.locationName) continue;
    subLocCounts.set(sub.locationName, (subLocCounts.get(sub.locationName) || 0) + Math.max(1, sub.userCountEstimate || 1));
    const matched =
      (sub.locationId && allLocationsById.get(sub.locationId)) ||
      allLocationsByName.get(sub.locationName.toLowerCase());
    const cur = locMap.get(sub.locationName) || {
      id: matched?.sysId || sub.locationId || sub.locationName,
      name: sub.locationName,
      city: matched?.city,
      country: matched?.country,
      ciCount: 0,
      subscriberCount: 0,
    };
    cur.subscriberCount += Math.max(1, sub.userCountEstimate || 1);
    locMap.set(sub.locationName, cur);
  }
  const impactedLocations = Array.from(locMap.values());
  const subscriberBreakdown = {
    totalSubscribers: matchedSubscribers.length,
    byDepartment: Array.from(deptCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
    byLocation: Array.from(subLocCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  };

  let recordedUsersSum: number | null = null;
  for (const c of [rootCi, ...impactedList]) {
    const u = c.attributes?.activeUsers;
    if (typeof u === 'number' && u > 0) {
      recordedUsersSum = (recordedUsersSum ?? 0) + u;
    }
  }
  for (const sub of matchedSubscribers) {
    if (sub.userCountEstimate > 0) {
      recordedUsersSum = (recordedUsersSum ?? 0) + sub.userCountEstimate;
    }
  }

  const recommendedActions: string[] = [];
  if (activeIncidents.length > 0) {
    recommendedActions.push(
      `Correlate ${activeIncidents.length} active incident(s) on blast path (${activeIncidents.map((i) => i.number).slice(0, 4).join(', ')}).`,
    );
  }
  if (scheduledChanges.length > 0) {
    recommendedActions.push(
      `Review ${scheduledChanges.length} open/scheduled Change Request(s) affecting this dependency chain (${scheduledChanges.map((c) => c.number).slice(0, 4).join(', ')}).`,
    );
  }
  if (openAlerts.length > 0) {
    recommendedActions.push(
      `Investigate ${openAlerts.length} open ITOM Event alert(s) on impacted CIs (${openAlerts.map((a) => a.number).slice(0, 4).join(', ')}).`,
    );
  }
  if (knowledgeArticles.length > 0) {
    recommendedActions.push(
      `Consult ${knowledgeArticles.length} linked Knowledge Runbook(s): ${knowledgeArticles.map((k) => k.number).slice(0, 3).join(', ')}.`,
    );
  }
  if (businessServices.length > 0) {
    recommendedActions.push(
      `Notify Business Service owners for ${businessServices.map((b) => b.name).slice(0, 3).join(', ')}.`,
    );
  }
  if (!rootCi.owner || !rootCi.supportGroup) {
    recommendedActions.push(
      `Remediate missing ${!rootCi.owner ? 'owned_by' : 'support_group'} on ${rootCi.name} to enable automated incident routing.`,
    );
  }
  if (upstreamCis.size === 0 && downstreamCis.size === 0) {
    recommendedActions.push(
      `No cmdb_rel_ci edges found for ${rootCi.name}. Run Service Mapping / Discovery or link parent Application Service.`,
    );
  }

  return {
    rootCiId: rootCi.id,
    rootCiName: rootCi.name,
    criticality: rootCi.criticality,
    upstreamImpact: {
      businessServices,
      businessApplications,
      applicationServices,
      allUpstreamCis: impactedList,
      totalUsersAffected: recordedUsersSum,
      financialRiskPerHourEur: null,
    },
    downstreamDependencies: downstreamList,
    activeIncidents,
    openAlerts,
    scheduledChanges,
    openProblems,
    knowledgeArticles,
    impactedLocations,
    subscriberBreakdown,
    affectedCisCount: upstreamCis.size + downstreamCis.size + 1,
    maxCascadeDepth: Math.max(upDepth, downDepth),
    recommendedActions,
  };
}
