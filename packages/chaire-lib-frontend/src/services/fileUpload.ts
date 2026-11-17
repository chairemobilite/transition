/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import type { FileUploadStatus } from 'chaire-lib-common/lib/utils/files/fileUpload/types';

/**
 * Upload a file to the server, in chunks. Each kind of upload has its own
 * socket route, and the server decides where to save the file and what to do
 * with it.
 *
 * @param file The file to upload
 * @param uploadKind The kind of upload
 * @param onStatus Called when the upload starts, then with the status of the
 * upload after each chunk
 * @returns The final status of the upload, `completed` or `error`
 */
export const uploadFileInChunks = async (
    file: File,
    uploadKind: string,
    onStatus: (status: FileUploadStatus) => void = () => undefined
): Promise<FileUploadStatus> => {
    try {
        // Request the chunk size from the server
        const chunkSize = await new Promise<number>((resolve) => {
            serviceLocator.socketEventManager.emit('getChunkSize', (size: number) => resolve(size));
        });

        // An empty file is still uploaded, as one empty chunk
        const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
        onStatus({ status: 'uploading', progress: 0 });

        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
            const start = chunkIndex * chunkSize;
            const end = Math.min(start + chunkSize, file.size);
            const chunkBuffer = await file.slice(start, end).arrayBuffer();

            // Upload the chunk
            const response = await new Promise<FileUploadStatus>((resolve) => {
                serviceLocator.socketEventManager.emit(
                    `uploadFileChunk.${uploadKind}`,
                    new Uint8Array(chunkBuffer),
                    { chunkIndex, totalChunks },
                    resolve
                );
            });
            if (response.status !== 'uploading' && response.status !== 'completed' && response.status !== 'error') {
                throw new Error(`Unknown upload status: ${response.status}`);
            }
            onStatus(response);
            if (response.status === 'error') {
                return response;
            }
        }
        return { status: 'completed' };
    } catch (error) {
        console.error('Error during file upload', error);
        const errorStatus: FileUploadStatus = { status: 'error', error: 'ErrorUploadingFile' };
        onStatus(errorStatus);
        return errorStatus;
    }
};
