import { readFileSync } from "node:fs";
import { parseEnvironment, parseIncident } from "../src";

export const readRepoFile = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

export const incidentIds = ["INC-1001", "INC-1002", "INC-1003", "INC-1004"];
export const loadEnvironment = () => parseEnvironment(readRepoFile("data/environment.json"));
export const loadIncident = (id: string) => parseIncident(readRepoFile(`data/incidents/${id}.json`));
