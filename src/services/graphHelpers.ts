import { CiRelationship, ConfigurationItem } from '../types/csdm';

export function getAvailableBusinessApps(cis: ConfigurationItem[]): ConfigurationItem[] {
  const preferred = cis.filter(
    (c) =>
      c.category === 'business_application' ||
      c.category === 'business_service' ||
      c.category === 'business_service_offering' ||
      c.category === 'application_service' ||
      c.tier <= 3,
  );
  // No fallback to "every CI": showing servers as Business Applications misstates the CMDB.
  return preferred;
}

export function getSupportingInfrastructureCis(
  businessApp: ConfigurationItem | undefined,
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
): ConfigurationItem[] {
  if (!businessApp) return [];

  const visited = new Set<string>();
  const queue = [businessApp.id];

  // Traverse downstream dependencies from selected root CI via cmdb_rel_ci
  while (queue.length > 0) {
    const curr = queue.shift()!;
    relationships.forEach((rel) => {
      if (rel.sourceId === curr && !visited.has(rel.targetId)) {
        visited.add(rel.targetId);
        queue.push(rel.targetId);
      }
    });
  }

  // If no downstream edges exist for this CI, inspect 1-hop upstream/peer edges in cmdb_rel_ci
  if (visited.size === 0) {
    relationships.forEach((rel) => {
      if (rel.targetId === businessApp.id && rel.sourceId !== businessApp.id) {
        visited.add(rel.sourceId);
      }
    });
  }

  return cis.filter((c) => visited.has(c.id));
}
