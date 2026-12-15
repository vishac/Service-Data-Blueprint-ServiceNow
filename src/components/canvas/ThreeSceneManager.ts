import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ConfigurationItem, CiRelationship, CsdmDomain } from '../../types/csdm';
import { CSDM_DOMAINS_INFO } from '../../data/mockCsdmData';

export type LayoutMode = 'layered' | 'cluster' | 'cloud_region';
export type SceneTheme = 'bright' | 'dark';

interface Node3DData {
  ci: ConfigurationItem;
  mesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  haloMesh?: THREE.Mesh;
  labelSprite?: THREE.Sprite;
  targetPos: THREE.Vector3;
  currentPos: THREE.Vector3;
  baseColor: THREE.Color;
  isFilteredOut?: boolean;
  expanded?: boolean;
}

interface Link3DData {
  rel: CiRelationship;
  curve: THREE.CatmullRomCurve3;
  tubeMesh: THREE.Line;
  particles: THREE.Points;
  particlePositions: Float32Array;
  particleProgress: Float32Array;
  particleCount: number;
}

export class ThreeSceneManager {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private animFrameId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private nodesMap: Map<string, Node3DData> = new Map();
  private links: Link3DData[] = [];
  private tierPlanes: THREE.Group = new THREE.Group();
  private gridHelpers: THREE.GridHelper[] = [];
  private currentTheme: SceneTheme = 'bright';

  private raycaster: THREE.Raycaster = new THREE.Raycaster();
  private mouse: THREE.Vector2 = new THREE.Vector2(-9999, -9999);
  private hoveredNodeId: string | null = null;
  private selectedNodeId: string | null = null;
  private isolatedNodeId: string | null = null;
  private layoutMode: LayoutMode = 'layered';
  private activeDomains: Set<CsdmDomain> = new Set([
    'sell_consume',
    'design',
    'manage_technical_services',
    'operate',
    'foundation',
  ]);

  private onNodeClickCallback?: (ci: ConfigurationItem | null) => void;
  private onNodeHoverCallback?: (ci: ConfigurationItem | null, mousePos: { x: number; y: number }) => void;

  private sphereGeom: THREE.SphereGeometry = new THREE.SphereGeometry(6, 24, 24);
  private boxGeom: THREE.BoxGeometry = new THREE.BoxGeometry(10, 10, 10);
  private octaGeom: THREE.OctahedronGeometry = new THREE.OctahedronGeometry(7);
  private torusGeom: THREE.TorusGeometry = new THREE.TorusGeometry(8, 0.8, 12, 32);

  private clock: THREE.Clock = new THREE.Clock();

  constructor(container: HTMLElement, initialTheme: SceneTheme = 'bright') {
    this.container = container;
    this.currentTheme = initialTheme;

    const bgHex = initialTheme === 'dark' ? 0x0b111a : 0xf6f7f9;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, 0.001);

    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(45, aspect, 1, 3000);
    this.camera.position.set(220, 160, 320);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 1400;
    this.controls.minDistance = 30;
    this.controls.target.set(0, 0, 0);

    this.setupLights();
    this.setupTierPlanes();
    this.setupEventListeners();
    this.setupResizeObserver();
    this.startLoop();
  }

  public setTheme(theme: SceneTheme) {
    this.currentTheme = theme;
    const bgHex = theme === 'dark' ? 0x0b111a : 0xf6f7f9;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, 0.001);

    // Rebuild tier planes and node labels for crisp Bright/Dark contrast
    this.tierPlanes.clear();
    this.gridHelpers = [];
    this.buildTierPlanesContent();

    this.nodesMap.forEach((node) => {
      if (node.labelSprite) {
        this.scene.remove(node.labelSprite);
        (node.labelSprite.material as THREE.SpriteMaterial).map?.dispose();
        (node.labelSprite.material as THREE.SpriteMaterial).dispose();
      }
      const nextSprite = this.createLabelSprite(node.ci.name, node.ci.category);
      nextSprite.visible = !node.isFilteredOut;
      nextSprite.position.set(node.currentPos.x, node.currentPos.y + 11, node.currentPos.z);
      this.scene.add(nextSprite);
      node.labelSprite = nextSprite;
    });
  }

  private setupLights() {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.85);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0x6fb5f7, 1.2);
    dirLight1.position.set(200, 400, 200);
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0x60a5fa, 0.85);
    dirLight2.position.set(-200, -200, -200);
    this.scene.add(dirLight2);

    const pointLight = new THREE.PointLight(0x1f4b99, 1.4, 600);
    pointLight.position.set(0, 50, 0);
    this.scene.add(pointLight);
  }

  private setupTierPlanes() {
    this.scene.add(this.tierPlanes);
    this.buildTierPlanesContent();
  }

  private buildTierPlanesContent() {
    const tierHeights = [140, 70, 0, -70, -140];
    const gridSecondary = this.currentTheme === 'dark' ? 0x1e293b : 0xcbd5e1;
    const gridOpacity = this.currentTheme === 'dark' ? 0.14 : 0.3;

    CSDM_DOMAINS_INFO.forEach((domain, idx) => {
      const y = tierHeights[idx];
      const radius = 180;
      const ringGeom = new THREE.RingGeometry(radius - 1.5, radius, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: domain.hex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: this.currentTheme === 'dark' ? 0.22 : 0.35,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.rotation.x = Math.PI / 2;
      ringMesh.position.y = y;
      this.tierPlanes.add(ringMesh);

      const gridHelper = new THREE.GridHelper(radius * 2, 12, domain.hex, gridSecondary);
      gridHelper.position.y = y;
      const materials = Array.isArray(gridHelper.material) ? gridHelper.material : [gridHelper.material];
      materials.forEach((m) => {
        m.transparent = true;
        m.opacity = gridOpacity;
      });
      this.gridHelpers.push(gridHelper);
      this.tierPlanes.add(gridHelper);
    });
  }

  private setupEventListeners() {
    const dom = this.renderer.domElement;

    const onPointerMove = (e: MouseEvent) => {
      const rect = dom.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      this.checkHover(e.clientX, e.clientY);
    };

    const onClick = (_e: MouseEvent) => {
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const meshes: THREE.Mesh[] = [];
      this.nodesMap.forEach((n) => {
        if (!n.isFilteredOut) meshes.push(n.mesh);
      });

      const intersects = this.raycaster.intersectObjects(meshes);
      if (intersects.length > 0) {
        const hitMesh = intersects[0].object as THREE.Mesh;
        const ciId = hitMesh.userData.ciId;
        const node = this.nodesMap.get(ciId);
        if (node) {
          this.setSelectedNode(ciId);
          this.onNodeClickCallback?.(node.ci);
          return;
        }
      }

      this.setSelectedNode(null);
      this.onNodeClickCallback?.(null);
    };

    const onDblClick = () => {
      if (this.selectedNodeId) {
        const node = this.nodesMap.get(this.selectedNodeId);
        if (node) {
          this.flyToNode(node.currentPos);
        }
      }
    };

    dom.addEventListener('mousemove', onPointerMove);
    dom.addEventListener('click', onClick);
    dom.addEventListener('dblclick', onDblClick);
  }

  private setupResizeObserver() {
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = entry.contentRect.width;
        const height = entry.contentRect.height;
        if (width > 0 && height > 0) {
          this.camera.aspect = width / height;
          this.camera.updateProjectionMatrix();
          this.renderer.setSize(width, height);
        }
      }
    });
    this.resizeObserver.observe(this.container);
  }

  public setCallbacks(
    onNodeClick: (ci: ConfigurationItem | null) => void,
    onNodeHover: (ci: ConfigurationItem | null, mousePos: { x: number; y: number }) => void,
  ) {
    this.onNodeClickCallback = onNodeClick;
    this.onNodeHoverCallback = onNodeHover;
  }

  public setData(cis: ConfigurationItem[], relationships: CiRelationship[]) {
    const activeCiIds = new Set(cis.map((c) => c.id));

    this.nodesMap.forEach((node, id) => {
      if (!activeCiIds.has(id)) {
        this.scene.remove(node.mesh);
        this.scene.remove(node.glowMesh);
        if (node.haloMesh) this.scene.remove(node.haloMesh);
        if (node.labelSprite) this.scene.remove(node.labelSprite);
        this.nodesMap.delete(id);
      }
    });

    cis.forEach((ci) => {
      const existing = this.nodesMap.get(ci.id);
      if (existing) {
        existing.ci = ci;
        this.updateNodeVisuals(existing);
      } else {
        const nodeData = this.createNodeObject(ci);
        this.nodesMap.set(ci.id, nodeData);
      }
    });

    this.recomputePositions();
    this.buildLinks(relationships);
  }

  private getStatusColor(status: string): THREE.Color {
    switch (status) {
      case 'critical':
        return new THREE.Color(0xdc2626);
      case 'degraded':
        return new THREE.Color(0xd97706);
      case 'maintenance':
        return new THREE.Color(0x0a76db);
      case 'offline':
        return new THREE.Color(0x6e6e6e);
      case 'operational':
      default:
        return new THREE.Color(0x1f4b99);
    }
  }

  private getGeometryForCategory(category: string): THREE.BufferGeometry {
    if (category.includes('database') || category.includes('storage')) {
      return new THREE.CylinderGeometry(5, 5, 8, 20);
    }
    if (category.includes('business') || category.includes('service')) {
      return this.octaGeom;
    }
    if (category.includes('cluster') || category.includes('cloud') || category.includes('region')) {
      return this.boxGeom;
    }
    return this.sphereGeom;
  }

  private createNodeObject(ci: ConfigurationItem): Node3DData {
    const geom = this.getGeometryForCategory(ci.category);
    const statusColor = this.getStatusColor(ci.status);

    const mat = new THREE.MeshStandardMaterial({
      color: statusColor,
      roughness: 0.25,
      metalness: 0.55,
      emissive: statusColor,
      emissiveIntensity: ci.status === 'critical' ? 0.85 : 0.22,
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData = { ciId: ci.id };
    this.scene.add(mesh);

    const glowMat = new THREE.MeshBasicMaterial({
      color: statusColor,
      transparent: true,
      opacity: 0.2,
      wireframe: true,
    });
    const glowMesh = new THREE.Mesh(geom.clone().scale(1.3, 1.3, 1.3), glowMat);
    this.scene.add(glowMesh);

    let haloMesh: THREE.Mesh | undefined;
    if (ci.status === 'critical' || ci.status === 'degraded') {
      const haloMat = new THREE.MeshBasicMaterial({
        color: statusColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.6,
      });
      haloMesh = new THREE.Mesh(this.torusGeom, haloMat);
      haloMesh.rotation.x = Math.PI / 2;
      this.scene.add(haloMesh);
    }

    const labelSprite = this.createLabelSprite(ci.name, ci.category);
    this.scene.add(labelSprite);

    return {
      ci,
      mesh,
      glowMesh,
      haloMesh,
      labelSprite,
      targetPos: new THREE.Vector3(0, 0, 0),
      currentPos: new THREE.Vector3(0, 0, 0),
      baseColor: statusColor,
      expanded: ci.expanded ?? true,
    };
  }

  private createLabelSprite(text: string, subtitle?: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 70;
    const ctx = canvas.getContext('2d')!;

    const isDark = this.currentTheme === 'dark';
    ctx.fillStyle = isDark ? 'rgba(11, 33, 24, 0.88)' : 'rgba(255, 255, 255, 0.94)';
    ctx.beginPath();
    ctx.roundRect(10, 8, 280, 54, 12);
    ctx.fill();

    ctx.strokeStyle = isDark ? 'rgba(96, 165, 250, 0.45)' : 'rgba(31, 75, 153, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#f3f4f6' : '#111827';
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    const truncatedText = text.length > 22 ? text.slice(0, 20) + '...' : text;
    ctx.fillText(truncatedText, 150, 34);

    if (subtitle) {
      ctx.fillStyle = isDark ? '#cbd5e1' : '#4b5563';
      ctx.font = '500 13px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(subtitle.replace(/_/g, ' '), 150, 52);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true, opacity: 0.95 });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(38, 9, 1);
    return sprite;
  }

  private updateNodeVisuals(node: Node3DData) {
    const color = this.getStatusColor(node.ci.status);
    (node.mesh.material as THREE.MeshStandardMaterial).color = color;
    (node.mesh.material as THREE.MeshStandardMaterial).emissive = color;
    (node.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity =
      node.ci.status === 'critical' ? 0.85 : 0.22;

    (node.glowMesh.material as THREE.MeshBasicMaterial).color = color;

    if (node.ci.status === 'critical' || node.ci.status === 'degraded') {
      if (!node.haloMesh) {
        const haloMat = new THREE.MeshBasicMaterial({
          color,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.6,
        });
        node.haloMesh = new THREE.Mesh(this.torusGeom, haloMat);
        node.haloMesh.rotation.x = Math.PI / 2;
        this.scene.add(node.haloMesh);
      } else {
        (node.haloMesh.material as THREE.MeshBasicMaterial).color = color;
      }
    } else if (node.haloMesh) {
      this.scene.remove(node.haloMesh);
      node.haloMesh = undefined;
    }
  }

  public setLayoutMode(mode: LayoutMode) {
    this.layoutMode = mode;
    this.tierPlanes.visible = mode === 'layered';
    this.recomputePositions();
  }

  public setDomainFilter(activeDomains: Set<CsdmDomain>) {
    this.activeDomains = activeDomains;
    this.nodesMap.forEach((node) => {
      const isVisible = this.activeDomains.has(node.ci.domain);
      node.isFilteredOut = !isVisible;
      node.mesh.visible = isVisible;
      node.glowMesh.visible = isVisible;
      if (node.haloMesh) node.haloMesh.visible = isVisible;
      if (node.labelSprite) node.labelSprite.visible = isVisible;
    });

    this.links.forEach((link) => {
      const source = this.nodesMap.get(link.rel.sourceId);
      const target = this.nodesMap.get(link.rel.targetId);
      const visible = !!(source && target && !source.isFilteredOut && !target.isFilteredOut);
      link.tubeMesh.visible = visible;
      link.particles.visible = visible;
    });
  }

  private recomputePositions() {
    const nodes = Array.from(this.nodesMap.values());

    if (this.layoutMode === 'layered') {
      const tierHeights: Record<number, number> = {
        1: 140,
        2: 70,
        3: 0,
        4: -70,
        5: -140,
      };

      const nodesByTier: Record<number, Node3DData[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
      nodes.forEach((n) => {
        const t = n.ci.tier || 3;
        nodesByTier[t]?.push(n);
      });

      Object.entries(nodesByTier).forEach(([tierStr, tierNodes]) => {
        const tier = parseInt(tierStr, 10);
        const y = tierHeights[tier] ?? 0;
        const count = tierNodes.length;
        const radius = tier === 4 ? 130 : 95 + count * 6;

        tierNodes.forEach((node, i) => {
          const angle = (i / Math.max(1, count)) * Math.PI * 2 + tier * 0.4;
          const x = Math.cos(angle) * radius;
          const z = Math.sin(angle) * radius;
          node.targetPos.set(x, y, z);
        });
      });
    } else if (this.layoutMode === 'cluster') {
      const domainCenters: Record<CsdmDomain, THREE.Vector3> = {
        sell_consume: new THREE.Vector3(0, 100, 80),
        design: new THREE.Vector3(-120, 40, -40),
        manage_technical_services: new THREE.Vector3(120, 20, -50),
        operate: new THREE.Vector3(0, -60, -90),
        foundation: new THREE.Vector3(0, -130, 90),
      };

      const domainGroups: Record<string, Node3DData[]> = {};
      nodes.forEach((n) => {
        domainGroups[n.ci.domain] = domainGroups[n.ci.domain] || [];
        domainGroups[n.ci.domain].push(n);
      });

      Object.entries(domainGroups).forEach(([domain, gNodes]) => {
        const center = domainCenters[domain as CsdmDomain] || new THREE.Vector3(0, 0, 0);
        gNodes.forEach((node, i) => {
          const phi = Math.acos(-1 + (2 * i) / Math.max(1, gNodes.length));
          const theta = Math.sqrt(gNodes.length * Math.PI) * phi;
          const r = 45;
          node.targetPos.set(
            center.x + r * Math.cos(theta) * Math.sin(phi),
            center.y + r * Math.sin(theta) * Math.sin(phi),
            center.z + r * Math.cos(phi),
          );
        });
      });
    } else {
      const regionCenters: Record<string, THREE.Vector3> = {
        'us-east-1': new THREE.Vector3(-80, 0, 0),
        AWS: new THREE.Vector3(-80, 40, -50),
        'On-Premises': new THREE.Vector3(110, -30, 40),
        Ashburn: new THREE.Vector3(90, -90, -40),
        Global: new THREE.Vector3(0, 110, 0),
      };

      nodes.forEach((node, i) => {
        const key = node.ci.region || node.ci.cloudProvider || 'Global';
        const center = regionCenters[key] || new THREE.Vector3(0, 0, 0);
        const angle = i * 1.6;
        const radius = 35 + (i % 3) * 15;
        node.targetPos.set(
          center.x + Math.cos(angle) * radius,
          center.y + Math.sin(angle) * 20,
          center.z + Math.sin(angle) * radius,
        );
      });
    }
  }

  private buildLinks(relationships: CiRelationship[]) {
    this.links.forEach((l) => {
      this.scene.remove(l.tubeMesh);
      this.scene.remove(l.particles);
      l.tubeMesh.geometry.dispose();
      (l.tubeMesh.material as THREE.Material).dispose();
      l.particles.geometry.dispose();
      (l.particles.material as THREE.Material).dispose();
    });
    this.links = [];

    relationships.forEach((rel) => {
      const source = this.nodesMap.get(rel.sourceId);
      const target = this.nodesMap.get(rel.targetId);
      if (!source || !target) return;

      const p1 = source.currentPos;
      const p2 = target.currentPos;
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      const dist = p1.distanceTo(p2);
      mid.y += Math.min(25, dist * 0.15);

      const curve = new THREE.CatmullRomCurve3([p1, mid, p2]);
      const points = curve.getPoints(24);
      const geom = new THREE.BufferGeometry().setFromPoints(points);

      const linkColor =
        rel.status === 'critical' ? 0xdc2626 : rel.status === 'degraded' ? 0xd97706 : 0x0a76db;

      const lineMat = new THREE.LineBasicMaterial({
        color: linkColor,
        transparent: true,
        opacity: 0.45,
      });
      const tubeMesh = new THREE.Line(geom, lineMat);
      this.scene.add(tubeMesh);

      const particleCount = 14;
      const particlePositions = new Float32Array(particleCount * 3);
      const particleProgress = new Float32Array(particleCount);

      for (let i = 0; i < particleCount; i++) {
        particleProgress[i] = i / particleCount;
        const pt = curve.getPoint(particleProgress[i]);
        particlePositions[i * 3] = pt.x;
        particlePositions[i * 3 + 1] = pt.y;
        particlePositions[i * 3 + 2] = pt.z;
      }

      const pGeom = new THREE.BufferGeometry();
      pGeom.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));

      const pMat = new THREE.PointsMaterial({
        color: 0x1f4b99,
        size: 3.5,
        transparent: true,
        opacity: 0.85,
        blending: THREE.NormalBlending,
      });

      const particles = new THREE.Points(pGeom, pMat);
      this.scene.add(particles);

      this.links.push({
        rel,
        curve,
        tubeMesh,
        particles,
        particlePositions,
        particleProgress,
        particleCount,
      });
    });
  }

  private checkHover(clientX: number, clientY: number) {
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const meshes: THREE.Mesh[] = [];
    this.nodesMap.forEach((n) => {
      if (!n.isFilteredOut) meshes.push(n.mesh);
    });

    const intersects = this.raycaster.intersectObjects(meshes);
    if (intersects.length > 0) {
      const hitMesh = intersects[0].object as THREE.Mesh;
      const ciId = hitMesh.userData.ciId;
      if (this.hoveredNodeId !== ciId) {
        this.hoveredNodeId = ciId;
        const node = this.nodesMap.get(ciId);
        if (node) {
          this.onNodeHoverCallback?.(node.ci, { x: clientX, y: clientY });
        }
      }
      this.container.style.cursor = 'pointer';
    } else {
      if (this.hoveredNodeId !== null) {
        this.hoveredNodeId = null;
        this.onNodeHoverCallback?.(null, { x: clientX, y: clientY });
      }
      this.container.style.cursor = 'default';
    }
  }

  public setSelectedNode(ciId: string | null) {
    this.selectedNodeId = ciId;
    this.updateHighlightState();
  }

  public setIsolatedNode(ciId: string | null) {
    this.isolatedNodeId = ciId;
    this.updateHighlightState();
  }

  private updateHighlightState() {
    const focusId = this.isolatedNodeId || this.selectedNodeId;

    if (!focusId) {
      this.nodesMap.forEach((n) => {
        if (!n.isFilteredOut) {
          (n.mesh.material as THREE.MeshStandardMaterial).opacity = 1.0;
          (n.mesh.material as THREE.MeshStandardMaterial).transparent = false;
          n.glowMesh.visible = true;
          if (n.labelSprite) n.labelSprite.visible = true;
        }
      });
      this.links.forEach((l) => {
        (l.tubeMesh.material as THREE.LineBasicMaterial).opacity = 0.45;
        l.particles.visible = true;
      });
      return;
    }

    const connectedIds = new Set<string>([focusId]);
    this.links.forEach((l) => {
      if (l.rel.sourceId === focusId) connectedIds.add(l.rel.targetId);
      if (l.rel.targetId === focusId) connectedIds.add(l.rel.sourceId);
    });

    this.nodesMap.forEach((n, id) => {
      const isConnected = connectedIds.has(id);
      const mat = n.mesh.material as THREE.MeshStandardMaterial;
      if (isConnected) {
        mat.opacity = 1.0;
        mat.transparent = false;
        n.glowMesh.visible = true;
        if (n.labelSprite) n.labelSprite.visible = true;
      } else {
        mat.transparent = true;
        mat.opacity = 0.15;
        n.glowMesh.visible = false;
        if (n.labelSprite) n.labelSprite.visible = false;
      }
    });

    this.links.forEach((l) => {
      const isRelLink = l.rel.sourceId === focusId || l.rel.targetId === focusId;
      const mat = l.tubeMesh.material as THREE.LineBasicMaterial;
      if (isRelLink) {
        mat.opacity = 0.9;
        l.particles.visible = true;
      } else {
        mat.opacity = 0.05;
        l.particles.visible = false;
      }
    });
  }

  public flyToNode(targetPos: THREE.Vector3) {
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const endTarget = targetPos.clone();
    const endPos = targetPos.clone().add(new THREE.Vector3(70, 50, 90));

    let progress = 0;
    const duration = 0.8;

    const animateCamera = () => {
      progress += 0.035 / duration;
      const t = Math.min(1, progress);
      const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;

      this.camera.position.lerpVectors(startPos, endPos, ease);
      this.controls.target.lerpVectors(startTarget, endTarget, ease);

      if (progress < 1) {
        requestAnimationFrame(animateCamera);
      }
    };
    animateCamera();
  }

  public resetCamera() {
    this.camera.position.set(220, 160, 320);
    this.controls.target.set(0, 0, 0);
  }

  public setTopDownView() {
    this.camera.position.set(0, 480, 1);
    this.controls.target.set(0, 0, 0);
  }

  public setIsometricView() {
    this.camera.position.set(280, 240, 280);
    this.controls.target.set(0, 0, 0);
  }

  public captureScreenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private startLoop() {
    const animate = () => {
      this.animFrameId = requestAnimationFrame(animate);

      const delta = this.clock.getDelta();
      const elapsed = this.clock.getElapsedTime();

      this.nodesMap.forEach((node) => {
        node.currentPos.lerp(node.targetPos, 0.08);
        node.mesh.position.copy(node.currentPos);
        node.glowMesh.position.copy(node.currentPos);

        if (node.labelSprite) {
          node.labelSprite.position.set(node.currentPos.x, node.currentPos.y + 11, node.currentPos.z);
        }

        if (node.haloMesh) {
          node.haloMesh.position.copy(node.currentPos);
          const scale = 1 + 0.25 * Math.sin(elapsed * 5);
          node.haloMesh.scale.set(scale, scale, scale);
        }
      });

      this.links.forEach((link) => {
        const source = this.nodesMap.get(link.rel.sourceId);
        const target = this.nodesMap.get(link.rel.targetId);
        if (!source || !target) return;

        const p1 = source.currentPos;
        const p2 = target.currentPos;
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
        const dist = p1.distanceTo(p2);
        mid.y += Math.min(25, dist * 0.15);

        link.curve.points = [p1, mid, p2];
        const pts = link.curve.getPoints(24);
        link.tubeMesh.geometry.setFromPoints(pts);

        const speed = (link.rel.trafficSpeed || 1.0) * 0.15 * delta;
        const positions = link.particlePositions;
        for (let i = 0; i < link.particleCount; i++) {
          link.particleProgress[i] = (link.particleProgress[i] + speed) % 1.0;
          const pt = link.curve.getPoint(link.particleProgress[i]);
          positions[i * 3] = pt.x;
          positions[i * 3 + 1] = pt.y;
          positions[i * 3 + 2] = pt.z;
        }
        link.particles.geometry.attributes.position.needsUpdate = true;
      });

      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };

    animate();
  }

  public destroy() {
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    this.renderer.dispose();
    if (this.container.contains(this.renderer.domElement)) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
