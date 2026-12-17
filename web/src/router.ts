// Hash routes, so a page refresh works on GitHub Pages.
import { useEffect, useState } from "react";

export type Route =
  | { page: "queue" }
  | { page: "incident"; id: string }
  | { page: "report"; id: string }
  | { page: "audit"; incident: string | null }
  | { page: "how" }
  | { page: "evaluation" };

export function parseHash(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "incidents" && parts[1]) return parts[2] === "report" ? { page: "report", id: parts[1] } : { page: "incident", id: parts[1] };
  if (parts[0] === "audit") return { page: "audit", incident: new URLSearchParams(query).get("incident") };
  if (parts[0] === "how-it-works") return { page: "how" };
  if (parts[0] === "evaluation") return { page: "evaluation" };
  return { page: "queue" };
}

export const href = {
  queue: "#/",
  incident: (id: string) => `#/incidents/${id}`,
  report: (id: string) => `#/incidents/${id}/report`,
  audit: (incident?: string) => (incident ? `#/audit?incident=${incident}` : "#/audit"),
  how: "#/how-it-works",
  evaluation: "#/evaluation",
};

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
