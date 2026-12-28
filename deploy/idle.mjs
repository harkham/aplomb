// Run in the container by deploy.sh: fails while an image is being created. A deployment would lose it, with the quota already spent.
const get = (path) => fetch(`http://127.0.0.1:8080/api/projects${path}`).then((r) => r.json())
const projects = await Promise.all((await get('')).map((p) => get(`/${p.id}`)))
const jobs = projects.flatMap((p) => [p.sorting, ...p.renders, ...p.views.flatMap((v) => [...v.assemblies, ...v.retouches, ...v.layers, ...Object.values(v.works ?? {}).map((w) => w.copy)])])
process.exit(jobs.some((j) => ['queued', 'running'].includes(j?.status)) ? 1 : 0)
