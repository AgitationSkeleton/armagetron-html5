/*

*************************************************************************

ArmageTron -- Just another Tron Lightcycle Game in 3D.
Copyright (C) 2000  Manuel Moos (manuel@moosnet.de)

**************************************************************************

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software
Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.
  
***************************************************************************

*/

#include "rModel.h"
#include <string>
#include <fstream>
#include <stdlib.h>
#include "rScreen.h"
#include "tString.h"
#include "tDirectories.h"
#include "tConfiguration.h"
#include "tLocale.h"
#include "rGL.h"
#include <string.h>

#define DONTDOIT
#include "rRender.h"

tCONFIG_ENUM(rDisplayListUsage);

static tConfItem<rDisplayListUsage> mod_udl("USE_DISPLAYLISTS", sr_useDisplayLists);

#ifndef DEDICATED

void Vec3::RenderVertex(){
    glVertex3f(x[0],x[1],x[2]);
}

void Vec3::RenderNormal(){
    glNormal3f(x[0],x[1],x[2]);
}
#endif

void rModel::Load(std::istream &in,const char *fileName){

#ifndef DEDICATED
    modelTexFacesCoherent = false;
    bool calc_normals=true;

    if (strstr(fileName,".mod")){ // old loader
        REAL xmax=-1E+32f, xmin=1E+32f;
        REAL zmax=-1E+32f, zmin=1E+32f;

        while (in && !in.eof()){
            char c;

            REAL x,y,z;
            int A,B,C;
            int num;

            if (!(in >> c)) break;
            switch (c){
            case('t'):
                // Optional per-vertex UVs after the vertex list, origin at top left.
                if (in >> num >> x >> y && num >= 0 && num < vertices.Len())
                    texVert[num] = Vec3(x,y,0);
                break;
            case('v'):
                            in >> num >> x >> y >> z;

                if (x > xmax)
                    xmax = x;
                if (x < xmin)
                    xmin = x;
                if (z > zmax)
                    zmax = z;
                if (z < zmin)
                    zmin = z;

                vertices[num]=Vec3(x,y,z);
                texVert[num]=Vec3(0,0,-1);
                normals[num]=Vec3(0,0,0);
                break;

            case('f'):
                            in >> A >> B >> C;
                modelFaces[modelFaces.Len()]=rModelFace(A,B,C);
                break;

            default:
                break;
            }
        }

        int i;
        for (i = vertices.Len()-1; i>=0; i--)
        {
            Vec3 &v = vertices[i];
            if (texVert[i].x[2] < 0)
                texVert[i] = Vec3((v.x[0]-xmin)/(xmax-xmin), (zmax-v.x[2])/(zmax-zmin), 0);
        }
        modelTexFacesCoherent = true;
        for (i = modelFaces.Len()-1; i>=0; i--)
        {
            modelTexFaces[i] = modelFaces[i];
        }

    }
    else{ // new 3DSMax loader
        int offset=0;       //
        int current_vertex=0; //

        tArray< int > translate(10000);

        enum {VERTICES,FACES} status=VERTICES;

        int my_vert=1;

        while(in && !in.eof()){
            char c;
            char word[100];
            in >> c;
            if (c=='*'){
                in >> word;
                if (!strcmp(word,"MESH_TVERT")){
                    int n;
                    REAL x,y,z;
                    in >> n >> x >> y >> z;
                    texVert[n]=Vec3(x,1-y,z);
                }

                if (!strcmp(word,"MESH_TFACE")){
                    int n;
                    int a,b,c;
                    in >> n >> a >> b >> c;
                    modelTexFaces[n]=rModelFace(a,b,c);
                }

                if (!strcmp(word,"MESH_VERTEX")){
                    if (status==FACES){
                        status=VERTICES;
                        offset+=current_vertex+1;
                    }

                    float vec[3];
                    in >> current_vertex >> vec[0] >> vec[1] >> vec[2];
                    int realvert=current_vertex+offset;

                    translate[realvert]=-1;
                    /*
                      for(int i=realvert-1;i>0;i--){
                      float dist=0;
                      for(int j=2;j>=0;j--)
                      dist+= (vec[j]-vertices[i].x[j])*(vec[j]-vertices[i].x[j]);
                      if (dist<.1)
                      translate[realvert]=i;
                      }
                    */
                    if (translate[realvert]<0){
                        translate[realvert]=my_vert;
                        //std::cerr << "v " << my_vert;
                        for(int i=0;i<3;i++){
                            //std::cerr << '\t' << vec[i]*.025; // change inch to meters
                            vertices[my_vert].x[i]=vec[i]*.025;
                        }
                        //std::cerr << '\n';
                        my_vert++;
                    }
                }
                if (!strcmp(word,"MESH_FACE")){
                    status=FACES;
                    in >> word;
                    in >> word;
                    //std::cerr << "f ";

                    int face=modelFaces.Len();

                    if (strcmp(word,"A:")){
                        std::cerr << "wrong face format: expected A:, got " << word << '\n';
                        exit(-1);
                    }
                    int n;
                    in >> n;
                    modelFaces[face].A[0]=translate[n+offset];
                    //std::cerr << '\t' << translate[n+offset];

                    in >> word;
                    if (strcmp(word,"B:")){
                        std::cerr << "wrong face format: expected B:, got " << word << '\n';
                        exit(-1);
                    }
                    in >> n;
                    modelFaces[face].A[1]=translate[n+offset];
                    // std::cerr << '\t' << translate[n+offset];

                    in >> word;
                    if (strcmp(word,"C:")){
                        std::cerr << "wrong face format: expected C:, got " << word << '\n';
                        exit(-1);
                    }
                    in >> n;
                    modelFaces[face].A[2]=translate[n+offset];
                    // std::cerr << '\t' << translate[n+offset];

                    // std::cerr << '\n';

                    word[0]='\0';
                }

            }
        }
    }

    if (calc_normals)
        for(int i=modelFaces.Len()-1;i>=0;i--){
            Vec3 &A=vertices(modelFaces[i].A[0]);
            Vec3 &B=vertices(modelFaces[i].A[1]);
            Vec3 &C=vertices(modelFaces[i].A[2]);
            Vec3 X(B.x[0]-A.x[0],B.x[1]-A.x[1],B.x[2]-A.x[2]);
            Vec3 Y(C.x[0]-A.x[0],C.x[1]-A.x[1],C.x[2]-A.x[2]);
            Vec3 normal(X.x[1]*Y.x[2]-X.x[2]*Y.x[1],
                        X.x[2]*Y.x[0]-X.x[0]*Y.x[2],
                        X.x[0]*Y.x[1]-X.x[1]*Y.x[0]);
            normal=normal*(1/normal.Norm());

            for(int j=2;j>=0;j--)
                normals[modelFaces[i].A[j]]+=normal;
        }
    for(int i=normals.Len()-1;i>=0;i--){
        normals[i]=normals[i]*(1/normals[i].Norm());
    }

#endif
}

rModel::rModel(const char *fileName)
{
#ifndef DEDICATED
    //	tString s;
    //s << "models/";
    //	s << fileName;

    std::ifstream in;

    if ( !tDirectories::Data().Open( in, fileName ) )
    {
        tERR_ERROR("\n\nModel file " << fileName << " could not be found.\n" <<
                   "are you sure you are running " << tOutput("$program_name") << " in it's own directory?\n\n");
    }
    else
    {
        Load(in,fileName);
    }
#endif
}

#ifndef DEDICATED
void rModel::Render(){
#ifdef AA_WEB_CLIENT
    Render(nullptr);
}
void rModel::Render(Vec3 const *up){
#endif
    if (!sr_glOut)
        return;
    if ( !displayList_.Call() )
    {
        // close pending glBegin() blocks
        RenderEnd();

        // model display lists should definitely be compiled before other lists
        rDisplayList::Cancel();

        // Whether the indexed glDrawElements path at the bottom of this
        // function can be used. Natively that is exactly what
        // modelTexFacesCoherent records: one index array can drive both the
        // vertex and the texture-coordinate array only when the two face lists
        // are identical.
        //
        // Under Emscripten it can never be used, so the immediate-mode branch
        // -- which is *not* a fallback here, it is the same code path every
        // other draw in this renderer already takes -- runs for every model.
        //
        // Why glDrawElements cannot work here:
        //
        //  * The call below passes GL_UNSIGNED_INT indices through a client
        //    pointer. Emscripten's emulation (src/lib/libglemu.js, the
        //    glDrawElements entry) forwards straight to WebGL only when no
        //    client attribute is enabled AND an element array buffer is bound.
        //    This function enables client arrays, and nothing in this tree ever
        //    binds an element array buffer, so it always takes the emulation
        //    path -- which asserts `type == GL_UNSIGNED_SHORT` and aborts the
        //    whole runtime on the first cycle drawn.
        //
        //  * Narrowing the indices to GL_UNSIGNED_SHORT gets past the assert
        //    but lands in prepareClientAttributes, which the emulation's own
        //    warnOnce on the next line says it "doesn't actually ... properly".
        //    Concretely: it is handed the *index* count and restrides that many
        //    vertices out of the client arrays, so for models/cycle_rear.mod it
        //    copies 243 vertices from arrays holding 34 -- a 2508-byte overread
        //    of each of vertices/normals/texVert, per model, per cycle, per
        //    frame.
        //    The drawn geometry survives (the indices only ever reach the
        //    correctly-copied leading entries), but nothing about that is worth
        //    buying, and paying for it would additionally cost either a second
        //    16-bit index array or a narrower rModelFace::A -- and rModelFace's
        //    layout is baked into the dedicated build too.
        //
        // The immediate-mode branch draws the same triangles: for the .mod
        // loader modelTexFaces is an element-wise copy of modelFaces (see
        // Load() above), which is what modelTexFacesCoherent asserts, so
        // indexing texVert by modelTexFaces yields exactly the coordinate
        // glTexCoordPointer would have fetched by vertex index. glTexCoord3fv
        // is real here -- src/emscripten/eCompat.cpp forwards it to
        // glTexCoord2f, and that file's comment establishes that dropping r is
        // lossless tree-wide.
        //
        // Note this is a per-frame cost either way: display lists are stubs in
        // the browser build (eCompat.cpp's glGenLists returns 0, so
        // displayList_.Call() is always false), so no branch here ever gets to
        // reuse compiled geometry.
#ifdef AA_WEB_CLIENT
        // THE BROWSER DRAWS A LIT MODEL FROM ONE ARRAY. The immediate-mode loop
        // below costs three calls out of wasm into libglemu.js per vertex (each
        // through an invoke_ trampoline, since -fexceptions wraps calls made
        // where a destructor must run), and on a phone the cycles' models were
        // about half the frame. RenderWebArrays draws the same triangles, in the
        // same order, with the same per-vertex light, as one glDrawArrays from an
        // interleaved client array -- the layout the emulation uploads as it is
        // (prepareClientAttributes' fast case), unlike the indexed path above.
        if ( up && modelFaces.Len() > 0 && modelTexFaces.Len() == modelFaces.Len() && normals.Len() > 0 )
        {
            RenderWebArrays( *up );
            return;
        }
#endif
#ifdef __EMSCRIPTEN__
        bool const useDrawElements = false;
#else
        bool const useDrawElements = modelTexFacesCoherent;
#endif

        bool texcoord=true;
        if (texVert.Len()<0)
            texcoord=false;
        if (modelTexFaces.Len()!=modelFaces.Len())
            texcoord=false;
        if ( !useDrawElements )
            texcoord=false;

        if (texcoord)
        {
            glTexCoordPointer(3,GL_FLOAT,0,&texVert[0]);
            glEnableClientState(GL_TEXTURE_COORD_ARRAY);
        }

           

        if ( !useDrawElements )
        {
            rDisplayListFiller filler( displayList_, false );
            glEnable(GL_CULL_FACE);

            // sigh, we need to do it the complicated way
            glBegin( GL_TRIANGLES );
            for(int i=modelFaces.Len()-1;i>=0;i--)
            {
                for(int j=0;j<=2;j++)
                {
                    if ( modelTexFaces.Len() > 0 )
                    {
                        glTexCoord3fv(reinterpret_cast<REAL *>(&(texVert(modelTexFaces(i).A[j]))));
                    }
                    if ( normals.Len() > 0 )
                    {
                        Vec3 const &normal = normals(modelFaces(i).A[j]);
#ifdef AA_WEB_CLIENT
                        if (up)
                        {
                            // Gouraud shading with an overhead key and cool sky fill.
                            REAL elevation = normal.x[0]*up->x[0] + normal.x[1]*up->x[1] + normal.x[2]*up->x[2];
                            REAL light = .57f + .48f*elevation;
                            if (light > 1) light = 1;
                            REAL spec = elevation > .78f ? (elevation-.78f)*4 : 0;
                            REAL blue = light + .09f*(1-light);
                            glColor3f(light,light+.04f*(1-light),blue+spec*.02f);
                        }
                        else
#endif
                            glNormal3fv(normal.x);
                    }
                    glVertex3fv(reinterpret_cast<REAL *>(&(vertices(modelFaces(i).A[j]))));
                }
            }
            glEnd();

            glDisable(GL_CULL_FACE);
        }
        else
        {
            // glDrawElements works
            if (normals.Len()>=vertices.Len())
            {
                glNormalPointer(GL_FLOAT,0,&normals[0]);
                glEnableClientState(GL_NORMAL_ARRAY);
            }
            glVertexPointer(3,GL_FLOAT,0,&vertices[0]);
            glEnableClientState(GL_VERTEX_ARRAY);

            rDisplayListFiller filler( displayList_, false );
            glEnable(GL_CULL_FACE);

            glDrawElements(GL_TRIANGLES,
                           modelFaces.Len()*3,
                           GL_UNSIGNED_INT,
                           &modelFaces(0));

            glDisable(GL_CULL_FACE);
        }


        glDisableClientState(GL_TEXTURE_COORD_ARRAY);
        glDisableClientState(GL_VERTEX_ARRAY);
        glDisableClientState(GL_NORMAL_ARRAY);
    }
}
#endif

#ifdef AA_WEB_CLIENT
void rModel::RenderWebArrays(Vec3 const &up)
{
    int const n = modelFaces.Len() * 3;
    if ( (int)webVerts_.size() != n )
    {
        // unrolled in the immediate-mode loop's order: faces last to first
        webVerts_.resize( n );
        webNormals_.resize( n );
        int k = 0;
        for(int i=modelFaces.Len()-1;i>=0;i--)
        {
            for(int j=0;j<=2;j++,k++)
            {
                WebVertex & v = webVerts_[k];
                Vec3 const & p = vertices(modelFaces(i).A[j]);
                Vec3 const & t = texVert(modelTexFaces(i).A[j]);
                v.p[0] = p.x[0]; v.p[1] = p.x[1]; v.p[2] = p.x[2];
                v.t[0] = t.x[0]; v.t[1] = t.x[1];
                v.c[3] = 1;
                webNormals_[k] = normals(modelFaces(i).A[j]);
            }
        }
    }

    // the light, as the immediate-mode loop computes it
    for(int k=0;k<n;k++)
    {
        Vec3 const & normal = webNormals_[k];
        REAL elevation = normal.x[0]*up.x[0] + normal.x[1]*up.x[1] + normal.x[2]*up.x[2];
        REAL light = .57f + .48f*elevation;
        if (light > 1) light = 1;
        REAL spec = elevation > .78f ? (elevation-.78f)*4 : 0;
        REAL blue = light + .09f*(1-light);
        float * c = webVerts_[k].c;
        c[0] = light; c[1] = light+.04f*(1-light); c[2] = blue+spec*.02f;
    }

    glEnable(GL_CULL_FACE);
    glVertexPointer(3, GL_FLOAT, sizeof(WebVertex), webVerts_[0].p);
    glTexCoordPointer(2, GL_FLOAT, sizeof(WebVertex), webVerts_[0].t);
    glColorPointer(4, GL_FLOAT, sizeof(WebVertex), webVerts_[0].c);
    glEnableClientState(GL_VERTEX_ARRAY);
    glEnableClientState(GL_TEXTURE_COORD_ARRAY);
    glEnableClientState(GL_COLOR_ARRAY);
    glDrawArrays(GL_TRIANGLES, 0, n);
    glDisableClientState(GL_COLOR_ARRAY);
    glDisableClientState(GL_TEXTURE_COORD_ARRAY);
    glDisableClientState(GL_VERTEX_ARRAY);
    glDisable(GL_CULL_FACE);
}
#endif

rModel::~rModel(){
    tCHECK_DEST;
}

static std::map<std::string, rModel *> sr_modelCache;

//! returns a model from the cache
rModel * rModel::GetModel(const char * filename)
{
    std::string key(filename);
    if(sr_modelCache.find(key) == sr_modelCache.end())
    {
        std::ifstream in;
        rModel * model = 0;
        if ( tDirectories::Data().Open( in, filename ) )
        {
            model = tNEW(rModel( filename ));
        }
        sr_modelCache[key] = model;
    }

    return sr_modelCache[key];
}

//! clears the model cache
void rModel::ClearCache()
{
    for(std::map<std::string, rModel *>::iterator iter = sr_modelCache.begin(); iter != sr_modelCache.end(); ++iter)
    {
        delete (*iter).second;
    }

    sr_modelCache.clear();
}





