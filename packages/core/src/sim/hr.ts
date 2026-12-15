// HR system (read-only)
import type { User } from "../contracts";
import type { Environment } from "./environment";

export function getEmployee(
  state: Environment,
  userId: string,
): Pick<User, "department" | "title" | "manager"> | null {
  const user = state.users.find((u) => u.id === userId);
  return user ? { department: user.department, title: user.title, manager: user.manager } : null;
}

export const getTravelNotices = (state: Environment, userId: string): Environment["travel"] =>
  state.travel.filter((t) => t.userId === userId);
