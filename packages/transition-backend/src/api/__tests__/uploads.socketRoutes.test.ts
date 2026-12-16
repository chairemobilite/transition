/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { EventEmitter } from 'events';
import type SocketIO from 'socket.io';
import uploadRoutes from '../uploads.socketRoutes';
import { getUploadDefinitions } from '../../services/uploads/uploadDefinitions';

describe('Upload routes', () => {
    test('Each kind has its upload route', () => {
        const socketStub = new EventEmitter();
        uploadRoutes(socketStub as unknown as SocketIO.Socket, 3);
        Object.keys(getUploadDefinitions('/path/to/userData/3')).forEach((kind) => {
            expect(socketStub.listenerCount(`uploadFileChunk.${kind}`)).toEqual(1);
        });
    });
});
