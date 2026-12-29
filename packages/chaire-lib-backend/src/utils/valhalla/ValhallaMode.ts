/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

import type * as Status from 'chaire-lib-common/lib/utils/Status';
import * as StatusUtils from 'chaire-lib-common/lib/utils/Status';
import type * as RoutingService from 'chaire-lib-common/lib/services/routing/RoutingService';
import type { RoutingMode } from 'chaire-lib-common/lib/config/routingModes';
import type osrm from 'osrm';

import fetchRetry from 'fetch-retry';
const fetch = fetchRetry(global.fetch);

import type {
    ValhallaMatchResults,
    ValhallaIsochroneResults,
    ValhallaLocation,
    ValhallaIsochroneOptions,
    ValhallaIsochroneContour,
    ValhallaCosting
} from './Valhalla';

const COMMON_FETCH_OPTIONS = {
    headers: {
        'Accept-Encoding': 'identity'
    }
};

// This type is used when making the request to the Valhalla API.
// The results are converted to the engine-agnostic RoutingService.TableResults type after.
interface ValhallaMatrixResults {
    sources_to_targets: {
        durations: (number | null)[][];
        distances: (number | null)[][];
    };
}

class ValhallaMode {
    private _mode: RoutingMode;
    private _host: string;
    private _port: number;
    private _isSecure: boolean;
    private _costing: ValhallaCosting;

    constructor(mode: RoutingMode, host: string, port: number, costing: ValhallaCosting, isSecure = false) {
        this._mode = mode;
        this._host = host || 'localhost';

        if (port <= 0) {
            throw new Error('ValhallaMode: port number must be valid');
        }

        this._port = port;
        this._isSecure = isSecure;
        this._costing = costing;
    }

    public async isAvailable(): Promise<boolean> {
        try {
            const response = await fetch(`${this.buildUrlPrefix()}/status`, {
                ...COMMON_FETCH_OPTIONS,
                method: 'GET',
                signal: AbortSignal.timeout(3000)
            });
            return response.ok;
        } catch (error) {
            console.warn('Could not check Valhalla server availability', error);
            return false;
        }
    }

    public getSupportedCalculations(): RoutingService.RoutingCalculationMethod[] {
        return ['route', 'tableFrom', 'tableTo', 'isochrone'];
    }

    public async route(
        params: RoutingService.RouteParameters
    ): Promise<Status.Status<osrm.RouteResults>> {
        this.validateParamMode(params.mode);
        const request = this.buildRouteRequest(params);

        return this.makeRequest<osrm.RouteResults>('/route', request);
    }

    public async match(
        _params: RoutingService.MapMatchParameters
    ): Promise<Status.Status<ValhallaMatchResults>> {
        throw new Error('Valhalla map matching is not implemented yet');
    }

    public async tableFrom(
        params: RoutingService.TableFromParameters
    ): Promise<Status.Status<RoutingService.TableResults>> {
        this.validateParamMode(params.mode);
        const sources: ValhallaLocation[] = [
            {
                lon: params.origin.geometry.coordinates[0],
                lat: params.origin.geometry.coordinates[1]
            }
        ];
        const targets: ValhallaLocation[] = params.destinations.map((destination) => ({
            lon: destination.geometry.coordinates[0],
            lat: destination.geometry.coordinates[1]
        }));

        return this.getTableResults(sources, targets);
    }

    public async tableTo(
        params: RoutingService.TableToParameters
    ): Promise<Status.Status<RoutingService.TableResults>> {
        this.validateParamMode(params.mode);
        const sources: ValhallaLocation[] = params.origins.map((origin) => ({
            lon: origin.geometry.coordinates[0],
            lat: origin.geometry.coordinates[1]
        }));
        const targets: ValhallaLocation[] = [
            {
                lon: params.destination.geometry.coordinates[0],
                lat: params.destination.geometry.coordinates[1]
            }
        ];

        return this.getTableResults(sources, targets);
    }

    public async isochrone(
        params: RoutingService.IsochroneParameters
    ): Promise<Status.Status<RoutingService.IsochroneResults>> {
        this.validateParamMode(params.mode);
        const contours: ValhallaIsochroneContour[] =
            'timeContours' in params
                ? params.timeContours!.map((time) => ({
                    time: time // in minutes
                }))
                : params.distanceContours.map((distance) => ({
                    distance: distance // in kilometers
                }));

        const parameters: ValhallaIsochroneOptions = {
            costing: this._costing,
            locations: [
                {
                    lat: params.center.coordinates[1],
                    lon: params.center.coordinates[0]
                }
            ],
            units: 'kilometers',
            contours,
            polygons: true,
            generalize: 0, // As detailed as possible. This could be turned into a parameter eventually.
        };

        const valhallaResult = await this.makeRequest<ValhallaIsochroneResults>(
            '/isochrone',
            parameters
        );
        if (StatusUtils.isStatusError(valhallaResult)) {
            return valhallaResult;
        }

        const features = valhallaResult.result.features.map(
            (feature): RoutingService.IsochroneResults['features'][number] => {
                if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') {
                    throw new Error(`Unsupported Valhalla isochrone geometry: ${feature.geometry.type}`);
                }

                return {
                    type: 'Feature',
                    geometry: feature.geometry,
                    properties: {
                        contour: feature.properties.contour,
                        metric: feature.properties.metric
                    }
                };
            }
        );

        return StatusUtils.createOk({ features });
    }

    private buildRouteRequest(params: RoutingService.RouteParameters) {
        const lastPointIndex = params.points.features.length - 1;
        const locations: ValhallaLocation[] = params.points.features.map((point, index) => {
            const location: ValhallaLocation = {
                lon: point.geometry.coordinates[0],
                lat: point.geometry.coordinates[1]
            };

            if (index > 0 && index < lastPointIndex && params.continueStraight !== undefined) {
                location.type = params.continueStraight ? 'break_through' : 'break';
            }

            return location;
        });

        return {
            // Ask Valhalla to return an OSRM-compatible response.
            format: 'osrm',
            shape_format: 'geojson',

            // Valhalla uses directions_type instead of OSRM's steps boolean.
            directions_type: params.showSteps ? 'instructions' : 'none',

            // Valhalla uses an integer for the number of alternate routes.
            // TODO: Make this parameter configurable
            alternates: params.withAlternatives ? 3 : 0,
            locations,
            costing: this._costing,
            units: 'kilometers'
        };
    }

    private async getTableResults(
        sources: ValhallaLocation[],
        targets: ValhallaLocation[]
    ): Promise<Status.Status<RoutingService.TableResults>> {
        const endpoint = '/sources_to_targets';
        const parameters = {
            sources,
            targets,
            costing: this._costing,
            units: 'kilometers',
            verbose: false
        };
        const matrixResult = await this.makeRequest<ValhallaMatrixResults>(endpoint, parameters);
        if (StatusUtils.isStatusError(matrixResult)) {
            return matrixResult;
        }

        const { durations: durationRows, distances: distanceRows } =
            matrixResult.result.sources_to_targets;
        if (
            durationRows.length !== sources.length ||
            distanceRows.length !== sources.length ||
            durationRows.some((row) => row.length !== targets.length) ||
            distanceRows.some((row) => row.length !== targets.length)
        ) {
            throw new Error('Valhalla matrix response dimensions do not match the request');
        }

        const durations =
            sources.length === 1 ? durationRows[0] : durationRows.map((row) => row[0]);
        const distancesInKilometers =
            sources.length === 1 ? distanceRows[0] : distanceRows.map((row) => row[0]);

        if (!durations || !distancesInKilometers) {
            throw new Error('Valhalla matrix response is missing result rows');
        }

        const query = `${this.buildUrlPrefix()}${endpoint}`;
        return StatusUtils.createOk({
            query,
            durations,
            distances: distancesInKilometers.map((distance) =>
                distance === null ? null : distance * 1000
            )
        });
    }

    private validateParamMode(mode: RoutingMode): void {
        if (mode !== this._mode) {
            throw new Error(`ValhallaMode: Calling function with wrong mode ${mode} ${this._mode}`);
        }
    }

    private async makeRequest<T>(
        endpoint: string,
        parameters: unknown
    ): Promise<Status.Status<T>> {
        const url = `${this.buildUrlPrefix()}${endpoint}`;

        const response = await fetch(url, {
            ...COMMON_FETCH_OPTIONS,
            method: 'POST',
            headers: {
                ...COMMON_FETCH_OPTIONS.headers,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(parameters)
        });

        const result = await response.json();

        if (response.ok) {
            return StatusUtils.createOk(result);
        }

        return StatusUtils.createError(result);
    }

    private buildUrlPrefix(): string {
        const protocol = this._isSecure ? 'https' : 'http';
        return `${protocol}://${this._host}:${this._port}`;
    }

    public getHostPort(): { host: string; port: number } {
        return {
            host: this._host,
            port: this._port
        };
    }
}

export default ValhallaMode;
