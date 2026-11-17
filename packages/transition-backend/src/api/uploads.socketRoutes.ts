/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type SocketIO from 'socket.io';

import { directoryManager } from 'chaire-lib-backend/lib/utils/filesystem/directoryManager';
import uploadSocketRoutes from 'chaire-lib-backend/lib/api/uploads.socketRoutes';
import serverConfig from 'chaire-lib-backend/lib/config/server.config';
import Users from 'chaire-lib-backend/lib/services/users/users';
import { getUploadDefinitions } from '../services/uploads/uploadDefinitions';

export default function (socket: SocketIO.Socket, userId: number) {
    // FIXME Can't use remaining as files may be deleted and this is set up once per user
    const quota = Users.getUserQuota(userId);
    const absoluteUserDir = `${directoryManager.userDataDirectory}/${userId}`;
    uploadSocketRoutes(socket, absoluteUserDir, getUploadDefinitions(absoluteUserDir), {
        maxFileSizeMB: Math.min(quota === -1 ? Number.MAX_VALUE : quota / 1024 / 1024, serverConfig.maxFileUploadMB)
    });
}
