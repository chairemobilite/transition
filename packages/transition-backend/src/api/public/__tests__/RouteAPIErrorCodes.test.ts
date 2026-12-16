/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { RouteAPIErrorCodes, toRouteAPIErrorCode } from '../RouteAPIErrorCodes';

test('Unmapped codes are returned as an internal error', () => {
    expect(toRouteAPIErrorCode('someOtherError')).toEqual(RouteAPIErrorCodes.InternalError);
});
