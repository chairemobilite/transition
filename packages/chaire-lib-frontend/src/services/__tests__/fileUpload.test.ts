/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { EventEmitter } from 'events';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import type { FileUploadOptions, FileUploadStatus } from 'chaire-lib-common/lib/utils/files/fileUpload/types';
import { uploadFileInChunks } from '../fileUpload';

// jsdom does not implement Blob.arrayBuffer, read the blob with a FileReader
if (Blob.prototype.arrayBuffer === undefined) {
    Blob.prototype.arrayBuffer = function (this: Blob) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(this);
        });
    };
}

type ChunkOptions = FileUploadOptions & { chunkIndex: number; totalChunks: number };

const chunkSize = 4;
const socketStub = new EventEmitter();
socketStub.on('getChunkSize', (callback: (size: number) => void) => callback(chunkSize));

// Answer like the server's upload route
const chunkListener = jest
    .fn()
    .mockImplementation((_chunk: Uint8Array, options: ChunkOptions, callback: (status: FileUploadStatus) => void) =>
        callback(
            options.chunkIndex + 1 === options.totalChunks
                ? { status: 'completed' }
                : { status: 'uploading', progress: (options.chunkIndex + 1) / options.totalChunks }
        )
    );
socketStub.on('uploadFileChunk', chunkListener);

const receivedChunks = () => chunkListener.mock.calls.map(([chunk]) => Buffer.from(chunk).toString());

const uploadOptions: FileUploadOptions = {
    uploadType: 'imports',
    data: { objects: 'test', filename: 'test.csv' }
};

beforeAll(() => serviceLocator.addService('socketEventManager', socketStub));
afterAll(() => serviceLocator.removeService('socketEventManager'));

beforeEach(() => {
    jest.clearAllMocks();
});

describe('uploadFileInChunks', () => {
    test('Upload a file in chunks, with the upload options', async () => {
        const onStatus = jest.fn();
        const status = await uploadFileInChunks(new File(['0123456789'], 'test.csv'), uploadOptions, onStatus);

        expect(status).toEqual({ status: 'completed' });
        expect(receivedChunks()).toEqual(['0123', '4567', '89']);
        expect(chunkListener.mock.calls.map(([, options]) => options)).toEqual([
            { ...uploadOptions, chunkIndex: 0, totalChunks: 3 },
            { ...uploadOptions, chunkIndex: 1, totalChunks: 3 },
            { ...uploadOptions, chunkIndex: 2, totalChunks: 3 }
        ]);
        expect(onStatus.mock.calls).toEqual([
            [{ status: 'uploading', progress: 0 }],
            [{ status: 'uploading', progress: 1 / 3 }],
            [{ status: 'uploading', progress: 2 / 3 }],
            [{ status: 'completed' }]
        ]);
    });

    test('Empty file is uploaded as one empty chunk', async () => {
        const status = await uploadFileInChunks(new File([], 'empty.csv'), uploadOptions);

        expect(status).toEqual({ status: 'completed' });
        expect(receivedChunks()).toEqual(['']);
        expect(chunkListener.mock.calls[0][1]).toEqual({ ...uploadOptions, chunkIndex: 0, totalChunks: 1 });
    });

    test('Error from the server stops the upload', async () => {
        const onStatus = jest.fn();
        chunkListener.mockImplementationOnce((_chunk, _options, callback) =>
            callback({ status: 'error', error: 'CannotWriteChunk' })
        );
        const status = await uploadFileInChunks(new File(['0123456789'], 'test.csv'), uploadOptions, onStatus);

        expect(status).toEqual({ status: 'error', error: 'CannotWriteChunk' });
        expect(chunkListener).toHaveBeenCalledTimes(1);
        expect(onStatus).toHaveBeenLastCalledWith({ status: 'error', error: 'CannotWriteChunk' });
    });

    test('Unknown status from the server', async () => {
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const onStatus = jest.fn();
        chunkListener.mockImplementationOnce((_chunk, _options, callback) => callback({ status: 'notUploaded' }));
        const status = await uploadFileInChunks(new File(['0123456789'], 'test.csv'), uploadOptions, onStatus);

        expect(status).toEqual({ status: 'error', error: 'ErrorUploadingFile' });
        expect(chunkListener).toHaveBeenCalledTimes(1);
        expect(onStatus).toHaveBeenLastCalledWith({ status: 'error', error: 'ErrorUploadingFile' });
        consoleErrorSpy.mockRestore();
    });
});
