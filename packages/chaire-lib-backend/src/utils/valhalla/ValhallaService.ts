/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

import type GeoJSON from 'geojson';

import type * as Status from 'chaire-lib-common/lib/utils/Status';
import * as StatusUtils from 'chaire-lib-common/lib/utils/Status';
import type { ValhallaMatchOptions } from 'chaire-lib-common/lib/api/Routing';
import type * as RoutingService from 'chaire-lib-common/lib/services/routing/RoutingService';
import { RoutingMode } from 'chaire-lib-common/lib/config/routingModes';
import type osrm from 'osrm';
import serverConfig from '../../config/server.config';

import fetchRetry from 'fetch-retry';
const fetch = fetchRetry(global.fetch);

import type {
    ValhallaMatchResults,
    ValhallaIsochroneResults,
    ValhallaLocation,
    ValhallaIsochroneOptions,
    ValhallaIsochroneContour,
    ValhallaCosting
} from 'chaire-lib-common/lib/api/Valhalla';

const COMMON_FETCH_OPTIONS = {
    headers: {
        'Accept-Encoding': 'identity'
    }
};

interface ValhallaMatrixResults {
    sources_to_targets: {
        durations: (number | null)[][];
        distances: (number | null)[][];
    };
}

class ValhallaService {
    private _host: string;
    private _port: number;
    private _isSecure: boolean;

    constructor(host: string, port: number, isSecure = false) {
        this._host = host || 'localhost';

        if (port <= 0) {
            throw new Error('ValhallaService: port number must be valid');
        }

        this._port = port;
        this._isSecure = isSecure;
    }

    public getAvailableRoutingModes(): RoutingMode[] {
        // Valhalla uses dynamic costing rather than a per-mode instance.
        return ['walking', 'cycling', 'driving'];
    }

    public getSupportedCalculations(): RoutingService.RoutingCalculationMethod[] {
        return ['route', 'tableFrom', 'tableTo', 'isochrone'];
    }

    public async route(
        params: RoutingService.RouteParameters
    ): Promise<Status.Status<osrm.RouteResults>> {
        const request = this.buildRouteRequest(params);

        return this.makeRequest<osrm.RouteResults>('/route', request);
    }

    public async match(
        params: ValhallaMatchOptions
    ): Promise<Status.Status<ValhallaMatchResults>> {
        throw new Error('Valhalla map matching is not implemented yet');
    }

    public async tableFrom(
        params: RoutingService.TableFromParameters
    ): Promise<Status.Status<RoutingService.TableResults>> {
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

        return this.getTableResults(sources, targets, params.mode);
    }

    public async tableTo(
        params: RoutingService.TableToParameters
    ): Promise<Status.Status<RoutingService.TableResults>> {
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

        return this.getTableResults(sources, targets, params.mode);
    }

    public async isochrone(
        params: RoutingService.IsochroneParameters
    ): Promise<Status.Status<RoutingService.IsochroneResults>> {
        const contours: ValhallaIsochroneContour[] =
            'timeContours' in params
                ? params.timeContours!.map((time) => ({
                    time: time // in minutes
                }))
                : params.distanceContours.map((distance) => ({
                    distance: distance // in kilometers
                }));

        const parameters: ValhallaIsochroneOptions = {
            costing: this.getCosting(params.mode),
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
            costing: this.getCosting(params.mode),
            units: 'kilometers'
        };
    }

    private async getTableResults(
        sources: ValhallaLocation[],
        targets: ValhallaLocation[],
        mode: string
    ): Promise<Status.Status<RoutingService.TableResults>> {
        const endpoint = '/sources_to_targets';
        const parameters = {
            sources,
            targets,
            costing: this.getCosting(mode),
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

    private getCosting(mode: string): ValhallaCosting {
        switch (mode) {
            case 'walking':
                return 'pedestrian';
            case 'cycling':
                return 'bicycle';
            case 'driving':
                return 'auto';
            default:
                throw new Error(`ValhallaService: unsupported routing mode ${mode}`);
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

// singleton:
const valhallaConfig = serverConfig.routing.valhalla;
if (!valhallaConfig) {
    throw new Error('Valhalla configuration not found');
}
const instance = new ValhallaService(valhallaConfig.host ?? 'localhost', valhallaConfig.port ?? 8002);
Object.freeze(instance);

export default instance;
