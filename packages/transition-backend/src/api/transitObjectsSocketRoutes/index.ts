/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type { EventEmitter } from 'events';

import pathRepositorySocketRoutes from './pathRepository.socketRoutes';

/**
 * Add all socket routes to access transit objects through object repository
 * interfaces. The userId is mandatory for those routes, as they need to be part
 * of an actual socket connection context with an actual user.
 *
 * @param {EventEmitter} socket The socket to listen on
 * @param {number} userId The ID of the user connecting to this socket.
 * Used for access control
 */
export default function (socket: EventEmitter, userId: number) {
    pathRepositorySocketRoutes(socket, userId);
}
