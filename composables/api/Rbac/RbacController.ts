import { GET, POST } from "../Common";
import type { AdminGetUserRolesByUidResponseDto, AdminUpdateUserRoleRequestDto, AdminUpdateUserRoleResponseDto } from "./RbacControllerDto";

const BACK_END_URI = environment.backendUri;
const RBAC_API_URI = `${BACK_END_URI}rbac`;

/**
 * 管理员核对目标用户身份并更新其角色
 * @param uid - 目标用户的公开 UID
 * @param newRoles - 目标用户的新角色
 * @returns 管理员更新用户角色的请求响应
 */
export const adminUpdateUserRoleController = async (uid: number, newRoles: string[]): Promise<AdminUpdateUserRoleResponseDto> => {
	const target = await GET(`${RBAC_API_URI}/adminGetUserRolesByUid?uid=${uid}`, { credentials: "include" }) as AdminGetUserRolesByUidResponseDto;
	if (!target.success || target.result?.uid !== uid || typeof target.result.uuid !== "string" || !target.result.uuid.trim())
		return { success: false, message: "无法核对目标用户身份" };

	const request: AdminUpdateUserRoleRequestDto = { uid, uuid: target.result.uuid, newRoles };
	return await POST(`${RBAC_API_URI}/adminUpdateUserRole`, request, { credentials: "include" }) as AdminUpdateUserRoleResponseDto;
};
